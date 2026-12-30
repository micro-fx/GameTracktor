// The Playnite add-on: one way, from Playnite to GameTracktor. It never changes anything in Playnite.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using Playnite.SDK;
using Playnite.SDK.Events;
using Playnite.SDK.Plugins;

namespace GameTracktor
{
    public class Saved { public string Key { get; set; } = ""; }

    public class SyncSettings : ObservableObject, ISettings
    {
        readonly SyncPlugin plugin;
        string key, before;
        public string Key { get => key; set => SetValue(ref key, value); }

        public SyncSettings(SyncPlugin plugin)
        {
            this.plugin = plugin;
            key = plugin.LoadPluginSettings<Saved>()?.Key ?? "";
        }
        public void BeginEdit() => before = Key;
        public void CancelEdit() => Key = before;
        public void EndEdit()
        {
            Key = (Key ?? "").Trim();
            plugin.SavePluginSettings(new Saved { Key = Key });
            if (Key != "" && Key != before) plugin.Sync(true);
        }
        public bool VerifySettings(out List<string> errors)
        {
            errors = new List<string>();
            if (!string.IsNullOrWhiteSpace(Key) && !Client.Parse(Key, out _, out _)) errors.Add("The GameTracktor key isn't complete. Copy it again from GameTracktor.");
            return errors.Count == 0;
        }
    }

    public class SyncPlugin : GenericPlugin
    {
        const string Note = "GameTracktor_Sync";
        static readonly ILogger log = LogManager.GetLogger();
        readonly SyncSettings settings;
        readonly SemaphoreSlim one = new SemaphoreSlim(1);

        public override Guid Id { get; } = Guid.Parse("6d0c1f0e-6a53-4a3f-9a57-1f3b8f0c7d21");

        public SyncPlugin(IPlayniteAPI api) : base(api)
        {
            settings = new SyncSettings(this);
            Properties = new GenericPluginProperties { HasSettings = true };
        }

        public override void OnApplicationStarted(OnApplicationStartedEventArgs args) => Sync(false);
        public override void OnLibraryUpdated(OnLibraryUpdatedEventArgs args) => Sync(false);
        public override void OnGameStopped(OnGameStoppedEventArgs args) => Sync(false);

        public override IEnumerable<MainMenuItem> GetMainMenuItems(GetMainMenuItemsArgs args)
        {
            yield return new MainMenuItem { MenuSection = "@GameTracktor", Description = "Sync now", Action = _ => Sync(true) };
        }

        // asked: the user started it, so always say how it went.
        public async void Sync(bool asked)
        {
            try
            {
                if (string.IsNullOrEmpty(settings.Key))
                {
                    if (asked) Say("GameTracktor: add your key first. Click here.", NotificationType.Error);
                    return;
                }
                await one.WaitAsync();
                try
                {
                    var libraries = PlayniteApi.Addons.Plugins.OfType<LibraryPlugin>().GroupBy(p => p.Id).ToDictionary(g => g.Key, g => g.First().Name);
                    var games = PlayniteApi.Database.Games.ToList();
                    var key = settings.Key;
                    var result = await Task.Run(() => Client.Send(key, Library.Read(games, libraries)));
                    PlayniteApi.Notifications.Remove(Note);
                    if (result.fresh > 0 || asked)
                        Say(result.waiting > 0 ? "GameTracktor: " + result.waiting + (result.waiting == 1 ? " game is" : " games are") + " waiting for your approval." : "GameTracktor is up to date.", NotificationType.Info);
                }
                finally { one.Release(); }
            }
            catch (SyncException e) { log.Warn(e.Message); Say("GameTracktor: " + e.Message, NotificationType.Error); }
            catch (Exception e) { log.Error(e, "GameTracktor sync failed"); Say("GameTracktor: the sync failed. Details are in Playnite's log.", NotificationType.Error); }
        }

        void Say(string text, NotificationType type) => PlayniteApi.MainView.UIDispatcher.Invoke(() =>
        {
            PlayniteApi.Notifications.Remove(Note);
            PlayniteApi.Notifications.Add(type == NotificationType.Error ? new NotificationMessage(Note, text, type, () => OpenSettingsView()) : new NotificationMessage(Note, text, type));
        });

        public override ISettings GetSettings(bool firstRunSettings) => settings;

        public override UserControl GetSettingsView(bool firstRunSettings)
        {
            var box = new TextBox { Margin = new Thickness(0, 8, 0, 8) };
            box.SetBinding(TextBox.TextProperty, new Binding("Key") { UpdateSourceTrigger = UpdateSourceTrigger.PropertyChanged });
            var panel = new StackPanel { Margin = new Thickness(20) };
            panel.Children.Add(new TextBlock { Text = "GameTracktor key" });
            panel.Children.Add(box);
            panel.Children.Add(new TextBlock { TextWrapping = TextWrapping.Wrap, Opacity = .7,
                Text = "Get it in GameTracktor: Settings, Playnite, Connect Playnite. Games are sent when Playnite starts, when its library updates and after you play. Your store sign-ins are never sent." });
            return new UserControl { Content = panel };
        }
    }
}
