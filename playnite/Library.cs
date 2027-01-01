// Turns Playnite games into what GameTracktor understands. No Playnite calls here, only its data.
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.Serialization;
using Playnite.SDK.Models;

namespace GameTracktor
{
    [DataContract]
    public class SyncGame
    {
        [DataMember] public string id;
        [DataMember] public string name;
        [DataMember] public string platform;
        [DataMember] public string extra;
        [DataMember] public string status;
        [DataMember] public int minutes;
        // When it was last played, in seconds since 1970. Only sent when known.
        [DataMember(EmitDefaultValue = false)] public long last;
        // Came with PlayStation Plus instead of being bought. Only sent when true.
        [DataMember(EmitDefaultValue = false)] public bool plus;
    }

    [DataContract]
    public class SyncBody
    {
        [DataMember] public List<SyncGame> games = new List<SyncGame>();
        // Games on platforms GameTracktor doesn't have.
        [DataMember(Name = "out")] public int left;
    }

    public static class Library
    {
        // libraries: the name of each library add-on, such as "Steam", by its id.
        public static SyncBody Read(IEnumerable<Game> games, IDictionary<Guid, string> libraries)
        {
            var body = new SyncBody();
            foreach (var game in games)
            {
                if (game.Hidden || string.IsNullOrWhiteSpace(game.Name)) continue;
                libraries.TryGetValue(game.PluginId, out var library);
                var store = ((library ?? "") + " " + (game.Source?.Name ?? "")).ToLowerInvariant();
                var place = Place(game.Platforms, store);
                if (place == null) { body.left++; continue; }
                body.games.Add(new SyncGame
                {
                    // The store's own number stays the same when Playnite is reinstalled; Playnite's doesn't.
                    id = game.PluginId == Guid.Empty || string.IsNullOrEmpty(game.GameId) ? game.Id.ToString("N") : game.PluginId.ToString("N") + ":" + game.GameId,
                    name = game.Name.Trim(),
                    platform = place,
                    extra = place == "PC" ? Store(store) : place == "Switch" ? Console(game.Platforms) : "",
                    status = Status(game.CompletionStatus?.Name, game.Playtime > 0),
                    minutes = (int)Math.Min(game.Playtime / 60, 50000000),
                    last = game.LastActivity is DateTime day && day.Year > 1970 ? new DateTimeOffset(day).ToUnixTimeSeconds() : 0,
                    plus = place.StartsWith("PS") && Plus(game)
                });
            }
            return body;
        }

        // The PlayStation library add-on marks these games with a tag, a source, or both, depending on its settings.
        static bool Plus(Game game) =>
            game.Source?.Name == "PlayStation Plus" || game.Tags?.Any(t => t?.Name == "PlayStation Plus") == true;

        // Playnite's own names for platforms, or words in the name of one the user made.
        static bool Is(Platform p, string id, params string[] words) =>
            p.SpecificationId == id || string.IsNullOrEmpty(p.SpecificationId) && words.Any(w => (p.Name ?? "").ToLowerInvariant().Contains(w));

        static string Place(List<Platform> platforms, string store)
        {
            var list = platforms?.Where(p => p != null).ToList() ?? new List<Platform>();
            if (list.Any(p => Is(p, "pc_windows", "windows", "pc") || Is(p, "pc_linux") || Is(p, "pc_dos") || Is(p, "macintosh"))) return "PC";
            if (list.Any(p => Is(p, "sony_playstation5", "playstation 5", "ps5"))) return "PS5";
            if (list.Any(p => Is(p, "sony_playstation4", "playstation 4", "ps4"))) return "PS4";
            if (list.Any(p => Is(p, "xbox_series", "xbox series") || Is(p, "xbox_one", "xbox one"))) return "Xbox";
            if (list.Any(p => Is(p, "nintendo_switch", "switch") || Is(p, "nintendo_switch2"))) return "Switch";
            if (list.Count > 0) return null;
            // No platform set: only a PC store or a Switch library leaves no doubt.
            if (store.Contains("nintendo")) return "Switch";
            return store.Contains("playstation") || store.Contains("psn") ? null : "PC";
        }

        static string Console(List<Platform> platforms)
        {
            if (platforms == null || platforms.Count == 0) return "";
            return platforms.Any(p => p != null && Is(p, "nintendo_switch2", "switch 2")) && !platforms.Any(p => p != null && p.SpecificationId == "nintendo_switch") ? "Switch 2" : "Switch 1";
        }

        // A word in the store's name, and what GameTracktor calls that store.
        static readonly string[][] Stores = new[]
        {
            "steam Steam", "gog GOG", "epic Epic", "ubisoft Ubisoft", "uplay Ubisoft", "battle.net Battle.net", "battlenet Battle.net",
            "origin EA", "electronic EA", "xbox Xbox", "microsoft Xbox"
        }.Select(s => s.Split(' ')).ToArray();

        static string Store(string store)
        {
            if (store.Trim() == "") return "";
            if (store.Contains("non-steam")) return "Other";      // shortcuts added to Steam by hand
            var hit = Stores.FirstOrDefault(s => store.Contains(s[0]));
            return hit != null ? hit[1] : store.Split(' ').Contains("ea") ? "EA" : "Other";
        }

        // Playnite's own statuses. Without one, or with one the user made, playtime decides.
        static string Status(string name, bool played)
        {
            switch ((name ?? "").Trim().ToLowerInvariant())
            {
                case "playing": case "grane": case "w trakcie": return "playing";
                case "on hold": return "hold";
                case "plan to play": return "backlog";
                case "not played": return "unplayed";
                case "played": return "played";
                case "beaten": return "beaten";
                case "completed": case "ukończone": case "ukończona": return "completed";
                case "abandoned": return "abandoned";
                default: return played ? "played" : "unplayed";
            }
        }
    }
}
