internal sealed class PreparedHost(
    string configuration,
    string control,
    string origin,
    bool hasWorker,
    DirectPreparation? preparation) : IAsyncDisposable
{
  internal string Configuration => configuration;
  internal string Control => control;
  internal string Origin => origin;
  internal bool HasWorker => hasWorker;
  internal IReadOnlyDictionary<string, string> EnvironmentVariables =>
      preparation?.EnvironmentVariables ?? new Dictionary<string, string>();

  internal static async Task<PreparedHost> CreateAsync(string root, CancellationToken cancellationToken)
  {
    DirectPreparation? preparation = null;
    try
    {
      var control = Environment.GetEnvironmentVariable("DOMUS_ASPIRE_CONTROL");
      var configuration = Environment.GetEnvironmentVariable("DOMUS_DEV_CONFIG");
      if (control is null)
      {
        preparation = await DirectPreparation.StartAsync(root, cancellationToken);
        control = preparation.Control;
        configuration = preparation.Configuration;
      }
      if (string.IsNullOrWhiteSpace(configuration) || !Path.IsPathFullyQualified(configuration))
        throw new InvalidOperationException("Set DOMUS_DEV_CONFIG to an absolute local configuration path.");

      var inspection = await new NativeControl(control, configuration).InspectAsync(cancellationToken);
      if (!inspection.Success
          || inspection.Body.GetProperty("validation").GetProperty("errors").GetArrayLength() != 0)
        throw new InvalidOperationException("Passive configuration validation failed. Run dev-inspect.");
      var active = inspection.Body.GetProperty("configuration").GetProperty("active");
      if (active.GetProperty("environment").GetString() is not ("single_user" or "development"))
        throw new InvalidOperationException("Aspire requires an explicit local authentication mode.");
      var origin = active.GetProperty("origin").GetString()
          ?? throw new InvalidOperationException("The selected application origin is missing.");
      return new PreparedHost(configuration, control, origin,
          active.GetProperty("production_worker").ValueKind != System.Text.Json.JsonValueKind.Null,
          preparation);
    }
    catch
    {
      if (preparation is not null) await preparation.DisposeAsync();
      throw;
    }
  }

  public async ValueTask DisposeAsync()
  {
    if (preparation is not null) await preparation.DisposeAsync();
  }
}
