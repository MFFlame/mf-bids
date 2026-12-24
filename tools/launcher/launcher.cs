using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("MF Bids")]
[assembly: AssemblyProduct("MF Bids launcher")]

/// Opens the installed MF Bids. That copy updates itself in place, so this file never has to change.
static class Launcher
{
    [STAThread]
    static int Main()
    {
        string app = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "mf-bids", "MF Bids.exe");
        try
        {
            if (!File.Exists(app)) throw new FileNotFoundException("MF Bids is not installed on this computer.\n\nGet it from github.com/MFFlame/mf-bids/releases");
            Process.Start(new ProcessStartInfo(app) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(app) });
            return 0;
        }
        catch (Exception e)
        {
            MessageBox.Show(e.Message, "MF Bids", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
