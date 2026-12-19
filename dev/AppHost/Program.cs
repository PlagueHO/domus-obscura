using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var compatibilityCheck = args.Contains("--compatibility-check");
var builder = DistributedApplication.CreateBuilder(
    args.Where(argument => argument != "--compatibility-check").ToArray());
var root = Path.GetFullPath(Path.Combine(builder.AppHostDirectory, "..", ".."));
var configuration = Environment.GetEnvironmentVariable("DOMUS_DEV_CONFIG");
if (string.IsNullOrWhiteSpace(configuration) || !Path.IsPathFullyQualified(configuration))
{
  throw new InvalidOperationException("Set DOMUS_DEV_CONFIG to an absolute local configuration path.");
}

var instance = Guid.NewGuid().ToString("N");
var viteDirectory = new DirectoryInfo(Path.Combine(root, "frontend", "node_modules", "vite"));
var vitePackage = viteDirectory.ResolveLinkTarget(returnFinalTarget: true)?.FullName
    ?? viteDirectory.FullName;
var viteModules = new[]
{
  Path.Combine(vitePackage, "dist", "client", "env.mjs"),
  Path.Combine(root, "frontend", "src", "OutputPreview.tsx"),
}.Select(path => new Uri(path).AbsolutePath.TrimStart('/')).ToArray();
var control = new NativeControl(
    Environment.GetEnvironmentVariable("DOMUS_ASPIRE_CONTROL")
        ?? throw new InvalidOperationException("Start AppHost through the dev-aspire launcher."),
    configuration);
var inspection = await control.InspectAsync();
if (!inspection.Success
    || inspection.Body.GetProperty("validation").GetProperty("errors").GetArrayLength() != 0)
{
  throw new InvalidOperationException("Passive configuration validation failed. Run dev-inspect.");
}
var active = inspection.Body.GetProperty("configuration").GetProperty("active");
if (active.GetProperty("environment").GetString() is not ("single_user" or "development"))
{
  throw new InvalidOperationException("Aspire requires an explicit local authentication mode.");
}
var frontend = builder.AddExecutable("frontend", "node", Path.Combine(root, "frontend"),
        Path.Combine("node_modules", "vite", "bin", "vite.js"), "--config", "vite.aspire.config.ts")
    .WithHttpEndpoint(isProxied: false)
    .WithHttpHealthCheck("/");
var vitePort = frontend.GetEndpoint("http").Property(EndpointProperty.Port);
frontend.WithArgs("--port", vitePort);
var domus = builder.AddRustApp("domus", root)
    .WithCargoPackage("domus")
    .WithCargoBinTarget("domus")
    .WithCargoLocked()
    .WithCargoFeatures("development-aspire")
    .WithOtlpExporter(OtlpProtocol.HttpProtobuf)
    .WithEnvironment("DOMUS_ASPIRE_VITE", ReferenceExpression.Create($"http://127.0.0.1:{vitePort}"))
    .WithEnvironment("DOMUS_ASPIRE_VITE_MODULES", System.Text.Json.JsonSerializer.Serialize(viteModules))
    .WithEnvironment(context =>
    {
      if (compatibilityCheck && CompatibilityCheck.FailBuild)
        context.EnvironmentVariables["RUSTFLAGS"] = "--domus-aspire-build-failure";
    })
    .WithArgs("developer-aspire", configuration, instance)
    .WithUrl(active.GetProperty("origin").GetString()
        ?? throw new InvalidOperationException("The selected application origin is missing."))
    .WaitFor(frontend);

var roles = new List<NativeRole> { new("api") };
if (active.GetProperty("production_worker").ValueKind != System.Text.Json.JsonValueKind.Null)
{
  roles.Add(new NativeRole("worker"));
}
foreach (var role in roles)
{
  builder.AddResource(role).WithParentRelationship(domus)
      .WithInitialState(new CustomResourceSnapshot
      {
        ResourceType = "native-process",
        Properties = [],
        State = new ResourceStateSnapshot("NotStarted", null),
      });
}
builder.Services.AddSingleton(services => new NativeStatus(
    control, instance, domus.Resource, roles.ToArray(),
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
if (compatibilityCheck)
{
  await CompatibilityCheck.RunAsync(app, root, configuration, control);
}
else
{
  await app.RunAsync();
}
