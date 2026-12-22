using Aspire.Hosting.ApplicationModel;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using Microsoft.Extensions.Hosting;

internal sealed class NativeRole(string name) : Resource(name);

internal sealed class NativeStatus(
    NativeControl control,
    string instance,
    IResource supervisor,
    NativeRole[] roles,
    Task<PreparedHost> preparation,
    NativeSupervisor owner,
    ResourceNotificationService notifications) : BackgroundService, IHealthCheck
{
  private volatile bool ready;
  private long readyVersion;
  private volatile string? readinessError;

  public Task<HealthCheckResult> CheckHealthAsync(
      HealthCheckContext context, CancellationToken cancellationToken = default) =>
      Task.FromResult(ready && owner.IsActive(Interlocked.Read(ref readyVersion))
          ? HealthCheckResult.Healthy("API revision, development assets and configured worker readiness confirmed.")
          : HealthCheckResult.Unhealthy(readinessError ?? "Native application readiness is not confirmed."));

  protected override async Task ExecuteAsync(CancellationToken stoppingToken)
  {
    var prepared = await preparation.WaitAsync(stoppingToken);
    while (!stoppingToken.IsCancellationRequested)
    {
      if (notifications.TryGetCurrentState(supervisor.Name, out var resource)
          && !resource.Snapshot.Urls.Any(url => url.Url == prepared.Origin))
      {
        await notifications.PublishUpdateAsync(supervisor, resource.ResourceId, snapshot => snapshot with
        {
          Urls = snapshot.Urls.Add(new UrlSnapshot("default", prepared.Origin, false)),
        });
      }
      await owner.AuthorizeAsync();
      var version = owner.LifecycleVersion;
      var reply = await control.SendAsync("status");
      var owned = owner.IsActive(version) && reply.Success
          && reply.Body.TryGetProperty("instance", out var reportedOwner)
          && reportedOwner.GetString() == instance;
      var nativeState = owned ? reply.Body.GetProperty("state").GetString() : null;
      ready = false;
      Interlocked.Exchange(ref readyVersion, version);
      ready = nativeState == "ready";
      readinessError = nativeState == "degraded"
          && reply.Body.TryGetProperty("readiness_error", out var error)
          ? error.GetString() : null;
      notifications.TryGetCurrentState(supervisor.Name, out var current);
      var state = ready ? "Ready"
          : nativeState == "degraded" ? "Degraded"
          : current?.Snapshot.State?.Text switch
          {
            "Stopping" => "Stopping",
            "Exited" or "Finished" => current.Snapshot.ExitCode is null or 0 ? "Stopped" : "Failed",
            "FailedToStart" => "Failed",
            "NotStarted" => "NotStarted",
            _ => "Starting",
          };
      foreach (var role in roles)
      {
        await owner.PublishRoleAsync(version, role, snapshot => snapshot with
        {
          IsHidden = role.Name == "worker" && !prepared.HasWorker,
          State = new ResourceStateSnapshot(state, state == "Failed" ? "error" : "info"),
          Properties = [
            new ResourcePropertySnapshot("role", role.Name),
            new ResourcePropertySnapshot("lifecycle-owner", supervisor.Name),
            new ResourcePropertySnapshot("readiness", readinessError ?? state),
          ],
        });
      }

      await Task.Delay(TimeSpan.FromSeconds(1), stoppingToken);
    }
  }
}
