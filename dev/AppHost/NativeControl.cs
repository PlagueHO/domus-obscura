using System.Diagnostics;
using System.Text;
using System.Text.Json;

internal sealed class NativeControl(Func<Task<(string Executable, string Configuration)>> connection)
{
  internal sealed record Reply(bool Success, JsonElement Body);

  internal NativeControl(string executable, string configuration)
      : this(() => Task.FromResult((executable, configuration))) { }

  public Task<Reply> InspectAsync(CancellationToken cancellationToken = default) =>
      ExecuteAsync("developer-inspect", cancellationToken: cancellationToken);
  public Task<Reply> SendAsync(string operation) => ExecuteAsync("developer-control", operation);

  private async Task<Reply> ExecuteAsync(
      string command, string? operation = null, CancellationToken cancellationToken = default)
  {
    var (executable, configuration) = await connection();
    var start = new ProcessStartInfo(executable)
    {
      UseShellExecute = false,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
    };
    start.ArgumentList.Add(command);
    start.ArgumentList.Add(configuration);
    if (operation is not null) start.ArgumentList.Add(operation);

    using var process = Process.Start(start)
        ?? throw new InvalidOperationException("Could not run native control.");
    var output = ReadBoundedAsync(process.StandardOutput, 4 * 1024 * 1024);
    var error = ReadBoundedAsync(process.StandardError, 64 * 1024);
    try
    {
      await process.WaitForExitAsync(cancellationToken);
    }
    catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
    {
      try
      {
        if (!process.HasExited) process.Kill(entireProcessTree: true);
      }
      catch (InvalidOperationException) when (process.HasExited) { }
      await process.WaitForExitAsync();
      throw;
    }
    await error;
    var text = await output;
    if (process.ExitCode != 0)
    {
      return new Reply(false, default);
    }

    using var document = JsonDocument.Parse(text);
    return new Reply(true, document.RootElement.Clone());
  }

  internal static async Task<string> ReadBoundedAsync(StreamReader reader, int limit)
  {
    var result = new StringBuilder();
    var buffer = new char[4096];
    var exceeded = false;
    int count;
    while ((count = await reader.ReadAsync(buffer)) > 0)
    {
      if (result.Length + count > limit)
      {
        exceeded = true;
      }
      if (!exceeded) result.Append(buffer, 0, count);
    }
    if (exceeded) throw new InvalidOperationException("Process output exceeded its bound.");
    return result.ToString();
  }
}
