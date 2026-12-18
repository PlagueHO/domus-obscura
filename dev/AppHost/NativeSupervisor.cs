using Aspire.Hosting;
using Aspire.Hosting.ApplicationModel;
using Aspire.Hosting.Rust;
using Microsoft.Extensions.Hosting;

internal sealed class NativeSupervisor(
    IResourceBuilder<RustAppResource> resource,
    NativeControl control,
    string instance,
    ResourceNotificationService notifications) : IHostedLifecycleService
{
  private readonly SemaphoreSlim operations = new(1, 1);
  private bool commandsWrapped;
  private bool launchRequested;
  private bool launchAuthorized;
  private volatile bool stopping;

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
      resource.WithCommand(name, original.DisplayName, async context =>
      {
        await operations.WaitAsync(context.CancellationToken);
        try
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
        }
        finally
        {
          operations.Release();
        }
      }, new CommandOptions { UpdateState = original.UpdateState });
    }

    commandsWrapped = true;
  }

  private async Task DrainAsync()
  {
    if (!launchRequested) return;
    // Without a grant, native startup cannot create API or worker children.
    if (launchAuthorized)
    {
      await ConfirmDrainAsync(
          () => control.SendAsync($"stop:{instance}"),
          () =>
          {
            var terminal = notifications.TryGetCurrentState(resource.Resource.Name, out var current)
                && current.Snapshot.State?.Text is "Exited" or "Finished" or "FailedToStart";
            return (terminal, current?.Snapshot.ExitCode);
          });
    }
    launchRequested = false;
  }

  internal static async Task ConfirmDrainAsync(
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

        return;
      }

      var current = exit();
      if (current.Terminal)
      {
        // Exit 2 is the native failed-start contract: every child has confirmed exit.
        if (current.ExitCode is 0 or 2)
        {
          return;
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
    await operations.WaitAsync();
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

  public Task StartingAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StartedAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StoppedAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StartAsync(CancellationToken cancellationToken) => Task.CompletedTask;
  public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
