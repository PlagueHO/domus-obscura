using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Aspire.Hosting.Rust;
using Microsoft.Extensions.Hosting;

internal sealed class NativeSupervisor(
    IResourceBuilder<RustAppResource> resource,
    NativeControl control,
    string instance,
    NativeRole[] roles,
    ResourceNotificationService notifications) : IHostedLifecycleService
{
  private readonly SemaphoreSlim operations = new(1, 1);
  private readonly SemaphoreSlim publications = new(1, 1);
  private bool commandsWrapped;
  private bool launchRequested;
  private bool launchAuthorized;
  private long lifecycleVersion;
  private int normalDrainCount;
  private volatile bool draining;
  private volatile bool stopping;

  internal long LifecycleVersion => Interlocked.Read(ref lifecycleVersion);
  internal int NormalDrainCount => Volatile.Read(ref normalDrainCount);
  internal bool IsActive(long version) =>
      !stopping && !draining && LifecycleVersion == version;

  public void BeforeStart()
  {
    if (stopping)
    {
      throw new InvalidOperationException("The AppHost is stopping.");
    }

    if (launchRequested)
    {
      throw new InvalidOperationException("The previous Rust launch has not drained.");
    }
    launchRequested = true;
    launchAuthorized = false;
    Interlocked.Increment(ref lifecycleVersion);
    draining = false;
    if (commandsWrapped)
    {
      return;
    }

    foreach (var name in new[]
    {
            KnownResourceCommands.StartCommand,
            KnownResourceCommands.StopCommand,
            KnownResourceCommands.RestartCommand,
        })
    {
      var original = resource.Resource.Annotations.OfType<ResourceCommandAnnotation>()
          .Single(command => command.Name == name);
      resource.WithCommand(name, original.DisplayName, context =>
          RunOperationAsync(async () =>
        {
          if (stopping)
          {
            return new ExecuteCommandResult
            {
              Success = false,
              Message = "The AppHost is stopping.",
            };
          }

          await DrainAsync();

          return await original.ExecuteCommand(context);
        }, context.CancellationToken), new CommandOptions { UpdateState = original.UpdateState });
    }

    commandsWrapped = true;
  }

  private async Task DrainAsync()
  {
    if (!launchRequested) return;
    // Without a grant, native startup cannot create API or worker children.
    if (launchAuthorized)
    {
      var normal = await ConfirmDrainAsync(
          () => control.SendAsync($"stop:{instance}"),
          () =>
          {
            var terminal = notifications.TryGetCurrentState(resource.Resource.Name, out var current)
                && current.Snapshot.State?.Text is "Exited" or "Finished" or "FailedToStart";
            return (terminal, current?.Snapshot.ExitCode);
          });
      if (normal) Interlocked.Increment(ref normalDrainCount);
    }
    launchRequested = false;
  }

  internal static async Task<bool> ConfirmDrainAsync(
      Func<Task<NativeControl.Reply>> stop,
      Func<(bool Terminal, int? ExitCode)> exit)
  {
    while (true)
    {
      var reply = await stop();
      if (reply.Success)
      {
        if (reply.Body.GetProperty("state").GetString() != "stopped")
        {
          throw new InvalidOperationException("Native shutdown remains unconfirmed.");
        }

        return true;
      }

      var current = exit();
      if (current.Terminal)
      {
        // Exit 2 is the native failed-start contract: every child has confirmed exit.
        if (current.ExitCode is 0 or 2)
        {
          return current.ExitCode == 0;
        }
        throw new InvalidOperationException(
            "The Rust resource exited without confirmed native shutdown. Inspect retained state.");
      }

      // Keep DCP alive until native control confirms drain or every child has exited.
      await Task.Delay(TimeSpan.FromMilliseconds(200));
    }
  }

  public async Task AuthorizeAsync()
  {
    if (!await operations.WaitAsync(0)) return;
    try
    {
      if (stopping || !launchRequested || launchAuthorized) return;
      var status = await control.SendAsync("status");
      if (!status.Success
          || status.Body.GetProperty("instance").GetString() != instance
          || status.Body.GetProperty("state").GetString() != "awaiting_start") return;
      // Latch before sending: a lost grant response must require native drain.
      launchAuthorized = true;
      var reply = await control.SendAsync($"start:{instance}");
      if (!reply.Success || reply.Body.GetProperty("state").GetString() != "starting")
        throw new InvalidOperationException("Native launch permission is unconfirmed.");
    }
    finally
    {
      operations.Release();
    }
  }

  public async Task StoppingAsync(CancellationToken cancellationToken)
  {
    stopping = true;
    try
    {
      await BeginDrainAsync();
    }
    catch (Exception)
    {
      Console.Error.WriteLine(
          "Native shutdown is unconfirmed. AppHost cleanup is blocked. Inspect retained state.");
      await Task.Delay(Timeout.InfiniteTimeSpan, CancellationToken.None);
    }
    await operations.WaitAsync(CancellationToken.None);
    try
    {
      try
      {
        await DrainAsync();
      }
      catch (Exception error) when (error is InvalidOperationException
          or IOException or System.ComponentModel.Win32Exception or System.Text.Json.JsonException)
      {
        Console.Error.WriteLine(
            "Native shutdown is unconfirmed. AppHost cleanup is blocked. Inspect retained state.");
        await Task.Delay(Timeout.InfiniteTimeSpan, CancellationToken.None);
      }
    }
    finally
    {
      operations.Release();
    }
  }

  internal async Task<T> RunOperationAsync<T>(Func<Task<T>> operation, CancellationToken cancellationToken)
  {
    await operations.WaitAsync(cancellationToken);
    try
    {
      await BeginDrainAsync();
      var result = await operation();
      Interlocked.Increment(ref lifecycleVersion);
      draining = false;
      return result;
    }
    finally
    {
      operations.Release();
    }
  }

  private async Task BeginDrainAsync()
  {
    draining = true;
    Interlocked.Increment(ref lifecycleVersion);
    await publications.WaitAsync();
    try
    {
      foreach (var role in roles)
      {
        await notifications.PublishUpdateAsync(role, snapshot => snapshot with
        {
          State = new ResourceStateSnapshot("Stopping", "info"),
          Properties = [
            new ResourcePropertySnapshot("role", role.Name),
            new ResourcePropertySnapshot("lifecycle-owner", resource.Resource.Name),
            new ResourcePropertySnapshot("readiness", "Stopping"),
          ],
        });
      }
    }
    finally
    {
      publications.Release();
    }
  }

  internal async Task PublishRoleAsync(
      long version, NativeRole role, Func<CustomResourceSnapshot, CustomResourceSnapshot> update)
  {
    await publications.WaitAsync();
    try
    {
      if (IsActive(version)) await notifications.PublishUpdateAsync(role, update);
    }
    finally
    {
      publications.Release();
    }
  }

  public Task StartingAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StartedAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StoppedAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StartAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
