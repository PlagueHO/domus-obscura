using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var compatibilityCheck = args.Contains("--compatibility-check");
var builder = DistributedApplication.CreateBuilder(
    args.Where(argument => argument != "--compatibility-check").ToArray());
var root = Path.GetFullPath(Path.Combine(builder.AppHostDirectory, "..", ".."));
using var preparationCancellation = new CancellationTokenSource();
var preparation = PreparedHost.CreateAsync(root, preparationCancellation.Token);

var instance = Guid.NewGuid().ToString("N");
var viteDirectory = new DirectoryInfo(Path.Combine(root, "frontend", "node_modules", "vite"));
var vitePackage = viteDirectory.ResolveLinkTarget(returnFinalTarget: true)?.FullName
    ?? viteDirectory.FullName;
var viteModules = new[]
{
  Path.Combine(vitePackage, "dist", "client", "env.mjs"),
  Path.Combine(root, "frontend", "src", "OutputPreview.tsx"),
}.Select(path => new Uri(path).AbsolutePath.TrimStart('/')).ToArray();
var control = new NativeControl(async () =>
{
  var prepared = await preparation;
  return (prepared.Control, prepared.Configuration);
});
var frontend = builder.AddExecutable("frontend", "node", Path.Combine(root, "frontend"),
        Path.Combine("node_modules", "vite", "bin", "vite.js"), "--config", "vite.aspire.config.ts")
    .WithHttpEndpoint(isProxied: false)
    .WithHttpHealthCheck("/");
var vitePort = frontend.GetEndpoint("http").Property(EndpointProperty.Port);
frontend.WithArgs("--port", vitePort);
frontend.OnBeforeResourceStarted(async (_, _, cancellationToken) =>
    await preparation.WaitAsync(cancellationToken));
var domus = builder.AddRustApp("domus", root)
    .WithCargoPackage("domus")
    .WithCargoBinTarget("domus")
    .WithCargoLocked()
    .WithCargoFeatures("development-aspire")
    .WithOtlpExporter(OtlpProtocol.HttpProtobuf)
    .WithEnvironment("DOMUS_ASPIRE_VITE", ReferenceExpression.Create($"http://127.0.0.1:{vitePort}"))
    .WithEnvironment("DOMUS_ASPIRE_VITE_MODULES", System.Text.Json.JsonSerializer.Serialize(viteModules))
    .WithEnvironment(async context =>
    {
      var prepared = await preparation.WaitAsync(context.CancellationToken);
      foreach (var (name, value) in prepared.EnvironmentVariables)
        context.EnvironmentVariables[name] = value;
      if (compatibilityCheck && CompatibilityCheck.FailBuild)
        context.EnvironmentVariables["RUSTFLAGS"] = "--domus-aspire-build-failure";
    })
    .WithArgs(async context =>
    {
      var prepared = await preparation.WaitAsync(context.CancellationToken);
      context.Args.Add("developer-aspire");
      context.Args.Add(prepared.Configuration);
      context.Args.Add(instance);
    })
    .WaitFor(frontend);

var roles = new List<NativeRole> { new("api"), new("worker") };
foreach (var role in roles)
{
  builder.AddResource(role).WithParentRelationship(domus)
      .WithInitialState(new CustomResourceSnapshot
      {
        ResourceType = "Rust process",
        IsHidden = role.Name == "worker",
        Properties = [],
        State = new ResourceStateSnapshot("NotStarted", null),
      });
}
builder.Services.AddSingleton(services => new NativeStatus(
    control, instance, domus.Resource, roles.ToArray(),
    preparation,
    services.GetRequiredService<NativeSupervisor>(),
    services.GetRequiredService<ResourceNotificationService>()));
builder.Services.AddHostedService(services => services.GetRequiredService<NativeStatus>());
builder.Services.AddHealthChecks().AddCheck<NativeStatus>("native-readiness");
domus.WithHealthCheck("native-readiness");

if (compatibilityCheck)
{
  domus.WithExplicitStart();
}

builder.Services.AddSingleton(services => new NativeSupervisor(
    domus,
    control,
    instance,
    roles.ToArray(),
    services.GetRequiredService<ResourceNotificationService>()));
builder.Services.AddSingleton<IHostedService>(
    services => services.GetRequiredService<NativeSupervisor>());
domus.OnBeforeResourceStarted((_, context, _) =>
{
  context.Services.GetRequiredService<NativeSupervisor>().BeforeStart();
  return Task.CompletedTask;
});
await using var app = builder.Build();
try
{
  if (compatibilityCheck)
  {
    var prepared = await preparation;
    await CompatibilityCheck.RunAsync(app, root, prepared.Configuration, control);
  }
  else
  {
    await app.RunAsync();
  }
}
finally
{
  preparationCancellation.Cancel();
  try
  {
    await using var prepared = await preparation;
  }
  catch (OperationCanceledException) when (preparationCancellation.IsCancellationRequested)
  {
  }
}
