// Sends the games to GameTracktor.
using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace GameTracktor
{
    [DataContract]
    public class SyncResult
    {
        [DataMember] public int fresh;
        [DataMember] public int waiting;
    }

    // An error whose message can be shown as it is.
    public class SyncException : Exception { public SyncException(string message) : base(message) { } }

    public static class Client
    {
        // A redirect means Cloudflare's sign-in page answered. The key must not follow it.
        static readonly HttpClient http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(60) };

        // The key is "address/secret".
        public static bool Parse(string key, out string address, out string secret)
        {
            var m = Regex.Match((key ?? "").Trim(), @"^(?:https://)?([a-z0-9.-]+(?::\d+)?)/([\w-]{43})$", RegexOptions.IgnoreCase | RegexOptions.ECMAScript);
            address = secret = "";
            if (!m.Success) return false;
            var host = m.Groups[1].Value;
            // Always encrypted, except for a test on the same computer.
            address = (Regex.IsMatch(host, @"^(localhost|127\.0\.0\.1)(:|$)") ? "http://" : "https://") + host + "/playnite";
            secret = m.Groups[2].Value;
            return true;
        }

        public static async Task<SyncResult> Send(string key, SyncBody body)
        {
            if (!Parse(key, out var address, out var secret)) throw new SyncException("The key isn't complete. Copy it again from GameTracktor.");
            var request = new HttpRequestMessage(HttpMethod.Post, address) { Content = new StringContent(Json(body), Encoding.UTF8, "application/json") };
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", secret);
            HttpResponseMessage response;
            try { response = await http.SendAsync(request).ConfigureAwait(false); }
            catch (Exception e) when (e is HttpRequestException || e is TaskCanceledException) { throw new SyncException("Couldn't reach GameTracktor. It will try again at the next sync."); }
            using (response)
            {
                var code = (int)response.StatusCode;
                if (code >= 300 && code < 400 || response.StatusCode == HttpStatusCode.Forbidden)
                    throw new SyncException("Cloudflare's sign-in is blocking the sync. Add /playnite as a public path in Cloudflare Access.");
                if (response.StatusCode == HttpStatusCode.Unauthorized) throw new SyncException("The key no longer works. Make a new one in GameTracktor, under Settings, Playnite.");
                if (!response.IsSuccessStatusCode) throw new SyncException("GameTracktor couldn't take the games (error " + code + ").");
                using (var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                {
                    try { return (SyncResult)new DataContractJsonSerializer(typeof(SyncResult)).ReadObject(stream); }
                    catch (SerializationException) { throw new SyncException("GameTracktor gave an unexpected answer. Check the key's address."); }
                }
            }
        }

        static string Json(SyncBody body)
        {
            using (var stream = new MemoryStream())
            {
                new DataContractJsonSerializer(typeof(SyncBody)).WriteObject(stream, body);
                return Encoding.UTF8.GetString(stream.ToArray());
            }
        }
    }
}
