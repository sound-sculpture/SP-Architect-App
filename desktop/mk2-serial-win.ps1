# SP Architect - SP-404 MK2 serial bridge for Windows.
#
# Node cannot configure a COM port's baud rate or read it without blocking, so
# the main process spawns this script instead. It owns the SerialPort and speaks
# a tiny line protocol on stdio:
#
#   stdout  READY                  -> port open, reader thread running
#           R<base64>              -> bytes received from the MK2
#           E<message>             -> fatal error (port closed / device gone)
#   stdin   <base64>\n             -> bytes to write to the MK2
#
# Everything is base64 so raw MIDI/system-exclusive bytes survive the text pipe.
param(
  [Parameter(Mandatory = $true)][string]$Port,
  [int]$Baud = 921600
)

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @"
using System;
using System.IO.Ports;
using System.Threading;

public class SpaMk2SerialBridge
{
    private readonly SerialPort port;
    private Thread reader;
    private volatile bool running;

    public SpaMk2SerialBridge(string name, int baud)
    {
        port = new SerialPort(name, baud, Parity.None, 8, StopBits.One);
        port.Handshake = Handshake.None;
        // The official app asserts DTR **and** RTS (control line state 0x0003)
        // before it talks; SparkyMK2 does the same. Without RTS the control
        // channel stays silent on some units.
        port.DtrEnable = true;
        port.RtsEnable = true;
        port.ReadBufferSize = 65536;
        port.WriteBufferSize = 65536;
        // Windows serialises reads and writes on one handle: a blocking read
        // makes every write wait for it. The reader below only calls Read when
        // BytesToRead says data is waiting, so these timeouts are just guards.
        port.ReadTimeout = 50;
        port.WriteTimeout = 5000;
    }

    public void Open()
    {
        port.Open();
        running = true;
        reader = new Thread(ReadLoop);
        reader.IsBackground = true;
        reader.Start();
    }

    /// Re-assert DTR + RTS once the port is open (control line state 0x0003).
    public void AssertLines()
    {
        port.DtrEnable = true;
        port.RtsEnable = true;
    }

    private void ReadLoop()
    {
        byte[] buffer = new byte[65536];
        while (running)
        {
            try
            {
                // Poll the driver instead of parking a blocking read on the
                // handle: on Windows a pending read blocks the next write for
                // as long as its timeout, which stalled 20 KB chunks.
                int available = port.BytesToRead;
                if (available <= 0)
                {
                    Thread.Sleep(2);
                    continue;
                }
                int count = port.Read(buffer, 0, Math.Min(available, buffer.Length));
                if (count <= 0) continue;
                Console.Out.WriteLine("R" + Convert.ToBase64String(buffer, 0, count));
                Console.Out.Flush();
            }
            catch (TimeoutException)
            {
                // Data moved between BytesToRead and Read; just poll again.
            }
            catch (Exception ex)
            {
                Fail(ex.Message);
                return;
            }
        }
    }

    public void WriteBase64(string payload)
    {
        byte[] data = Convert.FromBase64String(payload);
        port.Write(data, 0, data.Length);
    }

    private void Fail(string message)
    {
        try
        {
            Console.Out.WriteLine("E" + message.Replace("\r", " ").Replace("\n", " "));
            Console.Out.Flush();
        }
        catch
        {
            /* stdout gone: nothing left to report to */
        }
    }

    public void Stop()
    {
        running = false;
        try { port.Close(); }
        catch { /* already closed */ }
    }
}
"@

$bridge = New-Object SpaMk2SerialBridge($Port, $Baud)

try {
    $bridge.Open()
    # .NET can reset the lines while opening; assert them again, then let the
    # device settle (the official app waits ~350 ms before its first message).
    $bridge.AssertLines()
    Start-Sleep -Milliseconds 350
} catch {
    [Console]::Out.WriteLine("E" + $_.Exception.Message.Replace("`r", " ").Replace("`n", " "))
    [Console]::Out.Flush()
    exit 1
}

[Console]::Out.WriteLine("READY")
[Console]::Out.Flush()

try {
    while ($true) {
        $line = [Console]::In.ReadLine()
        if ($null -eq $line) { break }
        $line = $line.Trim()
        if ($line.Length -eq 0) { continue }
        try {
            $bridge.WriteBase64($line)
        } catch {
            [Console]::Out.WriteLine("E" + $_.Exception.Message.Replace("`r", " ").Replace("`n", " "))
            [Console]::Out.Flush()
            break
        }
    }
} finally {
    $bridge.Stop()
}
