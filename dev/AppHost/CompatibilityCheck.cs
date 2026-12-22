using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Microsoft.Extensions.DependencyInjection;

internal static class CompatibilityCheck
{
  internal static bool FailBuild;

  public static async Task RunAsync(
      DistributedApplication app, string root, string configuration, NativeControl control)
  {
    await CheckDrainBoundaryAsync();
    using var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(10));
    var commands = app.Services.GetRequiredService<ResourceCommandService>();
    var owner = app.Services.GetRequiredService<NativeSupervisor>();
    var stopped = false;
    await app.StartAsync(timeout.Token);
    try
    {
      FailBuild = true;
      await commands.ExecuteCommandAsync(
          "domus", KnownResourceCommands.StartCommand, timeout.Token);
      var notifications = app.Services.GetRequiredService<ResourceNotificationService>();
      while (true)
      {
        timeout.Token.ThrowIfCancellationRequested();
        if (notifications.TryGetCurrentState("domus", out var state)
            && state.Snapshot.State?.Text is "Exited" or "Finished"
            && state.Snapshot.ExitCode is not null and not 0) break;
        await Task.Delay(TimeSpan.FromMilliseconds(200), timeout.Token);
      }
      if ((await control.SendAsync("status")).Success)
        throw new InvalidOperationException("A failed Cargo build started a native owner.");
      await RequireCommandAsync(commands, "domus", KnownResourceCommands.StopCommand, timeout.Token);
      FailBuild = false;
      Console.WriteLine("Cargo build failure left no native owner and allowed a safe retry.");
      var start = await commands.ExecuteCommandAsync(
          "domus", KnownResourceCommands.StartCommand, timeout.Token);
      if (!start.Success)
      {
        throw new InvalidOperationException("The Rust resource failed to start.");
      }

      var processes = await WaitForProcessesAsync(control, timeout.Token);
      try
      {
        var inspection = await control.InspectAsync();
        var origin = inspection.Body.GetProperty("configuration").GetProperty("active")
            .GetProperty("origin").GetString()
            ?? throw new InvalidOperationException("The generated origin is missing.");
        await notifications.WaitForResourceAsync("domus",
            resource => resource.Snapshot.Urls.Any(url => url.Url == origin), timeout.Token)
            .WaitAsync(TimeSpan.FromSeconds(10), timeout.Token);
        await CheckBrowserAsync(root, origin, timeout.Token);
        await CheckTelemetryAsync(root, origin, timeout.Token);
        var unchanged = await control.SendAsync("status");
        var originalIds = processes.Select(entry => entry.Process.Id).ToHashSet();
        if (!unchanged.Success
            || !originalIds.SetEquals(unchanged.Body.GetProperty("processes").EnumerateArray()
                .Select(child => child.GetProperty("pid").GetInt32())
                .Append(unchanged.Body.GetProperty("supervisor_pid").GetInt32())))
        {
          throw new InvalidOperationException("Frontend hot reload restarted a native process.");
        }
        await CheckFrontendRecoveryAsync(commands, notifications, origin, control, timeout.Token);
        await CheckStoppingBoundaryAsync(
            owner, app.Services.GetRequiredService<NativeStatus>(), notifications,
            processes.Select(entry => entry.Role).Where(role => role != "supervisor").ToArray(),
            timeout.Token);
        await WaitForReadinessAsync(notifications, control, "ready", timeout.Token);

        var stale = await control.SendAsync($"stop:{Guid.NewGuid():N}");
        if (stale.Success)
        {
          throw new InvalidOperationException("A stale AppHost stopped another native owner.");
        }

        await CheckDuplicateAsync(root, configuration, timeout.Token);
        await CheckConfigurationAsync(configuration, origin, control, processes, timeout.Token);
        await RequireExitedAsync(processes, timeout.Token);
        foreach (var (_, process) in processes) process.Dispose();
        processes = await WaitForProcessesAsync(control, timeout.Token);
        originalIds = processes.Select(entry => entry.Process.Id).ToHashSet();
        var drains = owner.NormalDrainCount;
        await RequireCommandAsync(commands, "domus", KnownResourceCommands.RestartCommand, timeout.Token);
        RequireNormalDrain(owner, drains);
        await RequireExitedAsync(processes, timeout.Token);
        var restarted = await WaitForProcessesAsync(control, timeout.Token);
        try
        {
          if (restarted.Any(entry => originalIds.Contains(entry.Process.Id)))
          {
            throw new InvalidOperationException("Restart reused an old native process.");
          }
          drains = owner.NormalDrainCount;
          await RequireCommandAsync(commands, "domus", KnownResourceCommands.StopCommand, timeout.Token);
          RequireNormalDrain(owner, drains);
          await RequireExitedAsync(restarted, timeout.Token);
        }
        finally
        {
          foreach (var (_, process) in restarted) process.Dispose();
        }
        await CheckFailedStartupAsync(app, commands, origin, timeout.Token);
        await RequireCommandAsync(commands, "domus", KnownResourceCommands.StartCommand, timeout.Token);
        await RequireCommandAsync(commands, "domus", KnownResourceCommands.StopCommand, timeout.Token);
        await RequireCommandAsync(commands, "domus", KnownResourceCommands.StartCommand, timeout.Token);
        var shutdown = await WaitForProcessesAsync(control, timeout.Token);
        try
        {
          drains = owner.NormalDrainCount;
          await app.StopAsync(CancellationToken.None);
          stopped = true;
          RequireNormalDrain(owner, drains);
          await RequireExitedAsync(shutdown, timeout.Token);
        }
        finally
        {
          foreach (var (_, process) in shutdown) process.Dispose();
        }
        Console.WriteLine("Aspire restart, stop and AppHost shutdown confirmed native drain and process exit.");
      }
      finally
      {
        foreach (var (_, process) in processes)
        {
          process.Dispose();
        }
      }
    }
    finally
    {
      if (!stopped) await app.StopAsync(CancellationToken.None);
    }
  }

  private static async Task CheckDrainBoundaryAsync()
  {
    using var stopped = System.Text.Json.JsonDocument.Parse("""{"state":"stopped"}""");
    var pending = new TaskCompletionSource<NativeControl.Reply>(
        TaskCreationOptions.RunContinuationsAsynchronously);
    var drain = NativeSupervisor.ConfirmDrainAsync(() => pending.Task, () => (false, null));
    await Task.Delay(TimeSpan.FromMilliseconds(300));
    if (drain.IsCompleted) throw new InvalidOperationException("Delayed drain was bypassed.");
    pending.SetResult(new NativeControl.Reply(true, stopped.RootElement.Clone()));
    if (!await drain) throw new InvalidOperationException("Confirmed normal drain was not recorded.");
    if (await NativeSupervisor.ConfirmDrainAsync(
        () => Task.FromResult(new NativeControl.Reply(false, default)), () => (true, 2)))
      throw new InvalidOperationException("Failed startup was recorded as a normal drain.");
    if (!await NativeSupervisor.ConfirmDrainAsync(
        () => Task.FromResult(new NativeControl.Reply(false, default)), () => (true, 0)))
      throw new InvalidOperationException("The owning process's normal exit was not recorded.");
    foreach (var reply in new[]
    {
      new NativeControl.Reply(false, default),
      new NativeControl.Reply(true,
          System.Text.Json.JsonSerializer.SerializeToElement(new { state = "failed" })),
    })
    {
      var rejected = false;
      try
      {
        await NativeSupervisor.ConfirmDrainAsync(() => Task.FromResult(reply), () => (true, 1));
      }
      catch (InvalidOperationException) { rejected = true; }
      if (!rejected) throw new InvalidOperationException("Unconfirmed drain was accepted.");
    }
    Console.WriteLine("Delayed drain waits; unconfirmed control and native exits block restart.");
  }

  private static async Task CheckStoppingBoundaryAsync(
      NativeSupervisor owner, NativeStatus status, ResourceNotificationService notifications,
      string[] roles, CancellationToken cancellationToken)
  {
    var healthContext = new Microsoft.Extensions.Diagnostics.HealthChecks.HealthCheckContext();
    if ((await status.CheckHealthAsync(healthContext, cancellationToken)).Status
        != Microsoft.Extensions.Diagnostics.HealthChecks.HealthStatus.Healthy)
      throw new InvalidOperationException("Native readiness was not healthy before the drain check.");
    var previousVersion = owner.LifecycleVersion;
    var pending = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    var operation = owner.RunOperationAsync(() => pending.Task, cancellationToken);
    try
    {
      await owner.AuthorizeAsync().WaitAsync(TimeSpan.FromSeconds(1), cancellationToken);
      await owner.PublishRoleAsync(previousVersion, new NativeRole(roles[0]), snapshot => snapshot with
      {
        State = new ResourceStateSnapshot("Ready", "info"),
      });
      await Task.Delay(TimeSpan.FromMilliseconds(1500), cancellationToken);
      if (operation.IsCompleted
          || (await status.CheckHealthAsync(healthContext, cancellationToken)).Status
              == Microsoft.Extensions.Diagnostics.HealthChecks.HealthStatus.Healthy
          || roles.Any(role => !notifications.TryGetCurrentState(role, out var state)
              || state.Snapshot.State?.Text != "Stopping"))
        throw new InvalidOperationException("Readiness or native roles remained active during drain.");
    }
    finally
    {
      pending.TrySetResult(true);
      await operation;
    }
    Console.WriteLine("A delayed lifecycle operation clears readiness and publishes Stopping.");
  }

  private static async Task CheckTelemetryAsync(
      string root, string origin, CancellationToken cancellationToken)
  {
    using var client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false });
    using var request = await client.GetAsync($"{origin}/api/session", cancellationToken);
    request.EnsureSuccessStatusCode();
    foreach (var (signal, expected) in new[]
    {
      ("spans", "GET /api/session"),
      ("logs", "HTTP request completed"),
    })
    {
      for (var attempt = 0; ; attempt++)
      {
        var start = new ProcessStartInfo(Environment.GetEnvironmentVariable("DOMUS_ASPIRE_CLI") ?? "aspire")
        {
          WorkingDirectory = root,
          UseShellExecute = false,
          RedirectStandardOutput = true,
          RedirectStandardError = true,
        };
        foreach (var argument in new[] {
          "otel", signal, "api", "--apphost", Path.Combine("dev", "AppHost", "AppHost.csproj"),
          "--format", "Json", "--limit", "10", "--non-interactive", "--nologo",
        }) start.ArgumentList.Add(argument);
        using var process = Process.Start(start)
            ?? throw new InvalidOperationException("Could not read dashboard telemetry.");
        var output = NativeControl.ReadBoundedAsync(process.StandardOutput, 1024 * 1024);
        var error = NativeControl.ReadBoundedAsync(process.StandardError, 64 * 1024);
        await process.WaitForExitAsync(cancellationToken);
        var diagnostic = await error;
        var data = await output;
        if (process.ExitCode == 0 && data.Contains(expected, StringComparison.Ordinal)) break;
        if (attempt == 19)
        {
          var detail = System.Text.RegularExpressions.Regex.Replace(
              diagnostic.Length == 0 ? data : diagnostic, @"(?i)(login\?t=)[a-z0-9_-]+", "$1[redacted]");
          if (detail.Length > 256) detail = detail[..256];
          throw new InvalidOperationException(
              $"Dashboard {signal} were not received (CLI exit {process.ExitCode}): {detail}");
        }
        await Task.Delay(TimeSpan.FromSeconds(1), cancellationToken);
      }
    }
    Console.WriteLine("The authenticated Aspire dashboard received real API spans and structured logs.");
  }

  private static async Task CheckFrontendRecoveryAsync(
      ResourceCommandService commands, ResourceNotificationService notifications, string origin,
      NativeControl control, CancellationToken cancellationToken)
  {
    using var client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false });
    await WaitForReadinessAsync(notifications, control, "ready", cancellationToken);
    await RequireCommandAsync(commands, "frontend", KnownResourceCommands.StopCommand, cancellationToken);
    using (var response = await client.GetAsync(origin, cancellationToken))
    {
      if (response.StatusCode != HttpStatusCode.BadGateway)
        throw new InvalidOperationException("Missing Vite did not fail explicitly.");
    }
    using (var response = await client.GetAsync($"{origin}/api/session", cancellationToken))
      response.EnsureSuccessStatusCode();
    await WaitForReadinessAsync(notifications, control, "degraded", cancellationToken);
    await RequireCommandAsync(commands, "frontend", KnownResourceCommands.StartCommand, cancellationToken);
    while (true)
    {
      using var response = await client.GetAsync(origin, cancellationToken);
      if (response.IsSuccessStatusCode) break;
      await Task.Delay(TimeSpan.FromMilliseconds(200), cancellationToken);
    }
    await WaitForReadinessAsync(notifications, control, "ready", cancellationToken);
    Console.WriteLine("Vite failure left the API available and marked readiness degraded; restart restored it.");
  }

  private static async Task WaitForReadinessAsync(
      ResourceNotificationService notifications, NativeControl control, string expected,
      CancellationToken cancellationToken)
  {
    while (true)
    {
      cancellationToken.ThrowIfCancellationRequested();
      var status = await control.SendAsync("status");
      if (status.Success && status.Body.GetProperty("state").GetString() == expected
          && (expected != "degraded" || !string.IsNullOrEmpty(
              status.Body.GetProperty("readiness_error").GetString()))
          && notifications.TryGetCurrentState("api", out var api)
          && api.Snapshot.State?.Text == (expected == "ready" ? "Ready" : "Degraded"))
      {
        return;
      }
      await Task.Delay(TimeSpan.FromMilliseconds(200), cancellationToken);
    }
  }

  private static async Task CheckConfigurationAsync(
      string configuration, string origin, NativeControl control,
      List<(string Role, Process Process)> processes, CancellationToken cancellationToken)
  {
    var before = await control.SendAsync("status");
    var revision = before.Body.GetProperty("revision").GetString();
    var media = Path.Combine(Path.GetDirectoryName(Path.GetDirectoryName(configuration))!, "generated-primary");
    Directory.CreateDirectory(media);
    using var client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false });
    client.DefaultRequestHeaders.Add("Origin", origin);
    client.DefaultRequestHeaders.Add("x-domus-csrf", "1");
    using var preview = await client.PostAsJsonAsync($"{origin}/api/library/primary/inspect",
        new { path = media, backup = false }, cancellationToken);
    preview.EnsureSuccessStatusCode();
    var approval = (await preview.Content.ReadFromJsonAsync<JsonObject>(cancellationToken))
        ?? throw new InvalidOperationException("Generated folder review is missing.");
    approval.Remove("storage_layout");
    approval["confirm_separation"] = true;
    approval["backup"] = false;
    using var save = await client.PostAsJsonAsync($"{origin}/api/library/primary/changes", approval, cancellationToken);
    save.EnsureSuccessStatusCode();
    var saved = (await save.Content.ReadFromJsonAsync<JsonObject>(cancellationToken))
        ?? throw new InvalidOperationException("Generated folder approval is missing.");
    var activation = await control.SendAsync($"primary:{saved["id"]!.GetValue<long>()}");
    if (!activation.Success) throw new InvalidOperationException("Native folder activation failed.");
    while (true)
    {
      var status = await control.SendAsync("status");
      if (status.Success && status.Body.GetProperty("state").GetString() == "ready"
          && status.Body.GetProperty("revision").GetString() != revision)
      {
        if (status.Body.GetProperty("supervisor_pid").GetInt32() != processes[0].Process.Id)
          throw new InvalidOperationException("Configuration activation replaced the native owner.");
        break;
      }
      await Task.Delay(TimeSpan.FromMilliseconds(200), cancellationToken);
    }
    // A new ready revision is published only after the owner confirms a normal child drain.
    await RequireExitedAsync(processes.Skip(1).ToList(), cancellationToken);
    processes[0].Process.Dispose();
    processes.RemoveAt(0);
    Console.WriteLine("The native owner activated generated library configuration after coordinated drain.");
  }

  private static async Task CheckFailedStartupAsync(
      DistributedApplication app, ResourceCommandService commands, string origin,
      CancellationToken cancellationToken)
  {
    var address = new Uri(origin);
    using var occupied = new System.Net.Sockets.TcpListener(IPAddress.Loopback, address.Port);
    occupied.Start();
    await RequireCommandAsync(commands, "domus", KnownResourceCommands.StartCommand, cancellationToken);
    var notifications = app.Services.GetRequiredService<ResourceNotificationService>();
    while (true)
    {
      cancellationToken.ThrowIfCancellationRequested();
      if (notifications.TryGetCurrentState("domus", out var state)
          && state.Snapshot.State?.Text is "Exited" or "Finished"
          && state.Snapshot.ExitCode == 2) break;
      await Task.Delay(TimeSpan.FromMilliseconds(200), cancellationToken);
    }
    await RequireCommandAsync(commands, "domus", KnownResourceCommands.StopCommand, cancellationToken);
    Console.WriteLine("An occupied API port failed startup with confirmed native child exit.");
  }

  private static async Task RequireCommandAsync(
      ResourceCommandService commands, string resource, string name, CancellationToken cancellationToken)
  {
    var result = await commands.ExecuteCommandAsync(resource, name, cancellationToken);
    if (!result.Success) throw new InvalidOperationException($"The {resource} {name} command failed.");
  }

  private static void RequireNormalDrain(NativeSupervisor owner, int previous)
  {
    if (owner.NormalDrainCount != previous + 1)
      throw new InvalidOperationException("The native owner did not confirm a normal drain.");
  }

  private static async Task RequireExitedAsync(
      List<(string Role, Process Process)> processes, CancellationToken cancellationToken)
  {
    foreach (var (_, process) in processes)
    {
      await process.WaitForExitAsync(cancellationToken);
    }
  }

  private static async Task CheckBrowserAsync(
      string root, string origin, CancellationToken cancellationToken)
  {
    var start = new ProcessStartInfo("node")
    {
      WorkingDirectory = Path.Combine(root, "frontend"),
      UseShellExecute = false,
    };
    start.ArgumentList.Add(Path.Combine("browser", "aspire-check.mjs"));
    start.ArgumentList.Add(origin);
    using var process = Process.Start(start)
        ?? throw new InvalidOperationException("Could not start connected browser checks.");
    await process.WaitForExitAsync(cancellationToken);
    if (process.ExitCode != 0) throw new InvalidOperationException("Connected browser checks failed.");
  }

  private static async Task CheckDuplicateAsync(
      string root, string configuration, CancellationToken cancellationToken)
  {
    var start = new ProcessStartInfo(Path.Combine(root, "target", "debug",
        OperatingSystem.IsWindows() ? "domus.exe" : "domus"))
    {
      UseShellExecute = false,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
    };
    start.ArgumentList.Add("developer-aspire");
    start.ArgumentList.Add(configuration);
    start.ArgumentList.Add(Guid.NewGuid().ToString("N"));
    using var process = Process.Start(start)
        ?? throw new InvalidOperationException("Could not check duplicate native ownership.");
    var output = process.StandardOutput.ReadToEndAsync(cancellationToken);
    var error = process.StandardError.ReadToEndAsync(cancellationToken);
    await process.WaitForExitAsync(cancellationToken);
    await output;
    await error;
    if (process.ExitCode == 0) throw new InvalidOperationException("A duplicate supervisor started.");
  }

  private static async Task<List<(string Role, Process Process)>> WaitForProcessesAsync(
      NativeControl control, CancellationToken cancellationToken)
  {
    while (true)
    {
      cancellationToken.ThrowIfCancellationRequested();
      var reply = await control.SendAsync("status");
      if (reply.Success)
      {
        var status = reply.Body;
        if (status.GetProperty("state").GetString() == "ready")
        {
          var processes = new List<(string, Process)>
                    {
                        ("supervisor", ObserveProcess(
                            status.GetProperty("supervisor_pid").GetInt32())),
                    };
          processes.AddRange(status.GetProperty("processes").EnumerateArray()
              .Select(child => (
                  child.GetProperty("role").GetString()
                      ?? throw new InvalidOperationException("Missing child role."),
                  ObserveProcess(child.GetProperty("pid").GetInt32()))));
          return processes;
        }
      }

      await Task.Delay(TimeSpan.FromMilliseconds(200), cancellationToken);
    }
  }

  private static Process ObserveProcess(int id)
  {
    var process = Process.GetProcessById(id);
    _ = process.SafeHandle;
    return process;
  }
}
