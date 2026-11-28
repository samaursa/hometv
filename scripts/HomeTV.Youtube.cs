using System;
using System.Diagnostics;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class HomeTvYouTube
{
    internal const string RegistryPath = @"Software\Classes\hometv-youtube";
    private const string Home = "https://www.youtube.com/";

    internal static string Destination(string[] args)
    {
        if (args == null || args.Length != 1)
            return null;

        if (args[0] == "hometv-youtube:home")
            return Home;

        Match video = Regex.Match(args[0] ?? "", @"\Ahometv-youtube:watch/([A-Za-z0-9_-]{11})\z");
        return video.Success ? Home + "watch?v=" + video.Groups[1].Value : null;
    }

    [STAThread]
    private static int Main(string[] args)
    {
        string destination = Destination(args);
        if (destination == null)
            return 2;

        try
        {
            string firefox;
            string profile;
            using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RegistryPath))
            {
                firefox = key == null ? null : key.GetValue("FirefoxExecutable") as string;
                profile = key == null ? null : key.GetValue("FirefoxProfile") as string;
            }
            if (string.IsNullOrEmpty(firefox) || !Path.IsPathRooted(firefox) ||
                !string.Equals(Path.GetFileName(firefox), "firefox.exe", StringComparison.OrdinalIgnoreCase) ||
                !File.Exists(firefox))
            {
                MessageBox.Show("HomeTV could not find the configured Firefox installation.",
                    "HomeTV YouTube", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 3;
            }
            if (string.IsNullOrEmpty(profile) || !Path.IsPathRooted(profile) ||
                profile.IndexOf('"') >= 0 || !File.Exists(Path.Combine(profile, "prefs.js")))
            {
                MessageBox.Show("HomeTV could not find the configured Firefox profile.",
                    "HomeTV YouTube", MessageBoxButtons.OK, MessageBoxIcon.Information);
                return 3;
            }

            // Destination is rebuilt from a fixed HTTPS host and a validated ASCII video ID.
            // Target the existing profile so Firefox can route to it without the profile chooser.
            var start = new ProcessStartInfo(firefox,
                "--profile \"" + Path.GetDirectoryName(Path.Combine(profile, "prefs.js")) + "\" --new-tab " + destination);
            start.UseShellExecute = false;
            using (Process process = Process.Start(start)) { }
            return 0;
        }
        catch (Exception)
        {
            MessageBox.Show("HomeTV could not open YouTube in Firefox.",
                "HomeTV YouTube", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 4;
        }
    }
}
