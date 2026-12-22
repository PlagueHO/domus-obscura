using System.Diagnostics;
using System.Text.Json;

internal sealed class DirectPreparation(
    Process process, string configuration, string control,
    Dictionary<string, string> environment) : IAsyncDisposable
{
  private const string Prefix = "DOMUS_ASPIRE_PREPARED=";
  internal string Configuration => configuration;
  internal string Control => control;
  internal IReadOnlyDictionary<string, string> EnvironmentVariables => environment;

  internal static async Task<DirectPreparation> StartAsync(string root, CancellationToken cancellationToken)
  {
    var windows = OperatingSystem.IsWindows();
    var start = new ProcessStartInfo(windows ? "pwsh" : "cargo")
    {
      WorkingDirectory = root,
      UseShellExecute = false,
      RedirectStandardInput = true,
      RedirectStandardOutput = true,
    };
    foreach (var argument in windows
        ? new[] { "-NoProfile", "-File", Path.Combine(root, "dev.ps1"), "dev-aspire-prepare" }
        : new[] { "task", "dev-aspire-prepare" })
    {
      start.ArgumentList.Add(argument);
    }

    var process = Process.Start(start)
        ?? throw new InvalidOperationException("Could not start the developer preparation task.");
    try
    {
      string? line;
      while ((line = await process.StandardOutput.ReadLineAsync(cancellationToken)) is not null)
      {
        if (!line.StartsWith(Prefix, StringComparison.Ordinal))
        {
          Console.WriteLine(line);
          continue;
        }

        using var document = JsonDocument.Parse(line[Prefix.Length..]);
        var prepared = document.RootElement;
        var configuration = prepared.GetProperty("configuration").GetString()
            ?? throw new InvalidOperationException("The prepared configuration is missing.");
        var control = prepared.GetProperty("control").GetString()
            ?? throw new InvalidOperationException("The native control helper is missing.");
        foreach (System.Collections.DictionaryEntry entry in Environment.GetEnvironmentVariables())
        {
          var name = (string)entry.Key;
          if (name.StartsWith("TURBOJPEG_", StringComparison.OrdinalIgnoreCase)
              || name.Contains("_TURBOJPEG_", StringComparison.OrdinalIgnoreCase))
            Environment.SetEnvironmentVariable(name, null);
        }
        var environment = new Dictionary<string, string>();
        foreach (var variable in prepared.GetProperty("environment").EnumerateObject())
        {
          var value = variable.Value.GetString()
              ?? throw new InvalidOperationException("The prepared build environment is invalid.");
          environment.Add(variable.Name, value);
        }
        return new DirectPreparation(process, configuration, control, environment);
      }

      await process.WaitForExitAsync();
      throw new InvalidOperationException(
          $"Developer preparation failed with exit code {process.ExitCode}.");
    }
    catch
    {
      process.StandardInput.Close();
      if (cancellationToken.IsCancellationRequested && !process.HasExited)
      {
        try { process.Kill(entireProcessTree: true); }
        catch (InvalidOperationException) when (process.HasExited) { }
      }
      await process.WaitForExitAsync();
      process.Dispose();
      throw;
    }
  }

  public async ValueTask DisposeAsync()
  {
    process.StandardInput.Close();
    await process.WaitForExitAsync();
    if (process.ExitCode != 0)
      throw new InvalidOperationException("Developer preparation cleanup failed.");
    process.Dispose();
  }
}
