using System.Diagnostics;
using System.Text;
using System.Text.Json;

internal sealed class NativeControl(string executable, string configuration)
{
  internal sealed record Reply(bool Success, JsonElement Body);

  public Task<Reply> InspectAsync() => ExecuteAsync("developer-inspect", configuration);
  public Task<Reply> SendAsync(string operation) =>
      ExecuteAsync("developer-control", configuration, operation);

  private async Task<Reply> ExecuteAsync(params string[] arguments)
  {
    var start = new ProcessStartInfo(executable)
    {
      UseShellExecute = false,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
    };
    foreach (var argument in arguments)
    {
      start.ArgumentList.Add(argument);
    }

    using var process = Process.Start(start)
        ?? throw new InvalidOperationException("Could not run native control.");
    var output = ReadBoundedAsync(process.StandardOutput, 4 * 1024 * 1024);
    var error = ReadBoundedAsync(process.StandardError, 64 * 1024);
    await process.WaitForExitAsync();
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
