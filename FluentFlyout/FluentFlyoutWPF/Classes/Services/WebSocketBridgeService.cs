// Copyright (c) 2024-2026 The FluentFlyout Authors
// SPDX-License-Identifier: GPL-3.0-or-later

using System.IO;
using System.Net.WebSockets;
using System.Text.Json;

namespace FluentFlyoutWPF.Classes.Services;

/// <summary>
/// What a bridged player (Pear Desktop or VacuumTube) is playing. Times are in seconds.
/// </summary>
public sealed record BridgeState(
    string? Type,
    string? App,
    string? Title,
    string? Artist,
    string? Artwork,
    bool IsPlaying,
    bool IsLiked,
    double Progress,
    double Duration,
    bool SponsorBlockActive);

/// <summary>
/// Keeps a connection to the local WebSocket server of one player and reconnects when it's lost.
/// </summary>
public sealed class BridgeClient
{
    private static readonly NLog.Logger Logger = NLog.LogManager.GetCurrentClassLogger();
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private static readonly TimeSpan ReconnectDelay = TimeSpan.FromSeconds(3);
    private const int MaxMessageSize = 64 * 1024;

    private readonly Uri _uri;
    private readonly string[] _sessionIdParts;
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private volatile ClientWebSocket? _socket;
    private volatile BridgeState? _state;

    /// <summary>Raised on a background thread when the state changes or the connection is lost.</summary>
    public event Action<BridgeClient>? Changed;

    public BridgeClient(string app, string displayName, int port, params string[] sessionIdParts)
    {
        App = app;
        DisplayName = displayName;
        _uri = new Uri($"ws://127.0.0.1:{port}");
        _sessionIdParts = sessionIdParts;
    }

    public string App { get; }

    /// <summary>The name of the player as Windows shows it, which app filters use.</summary>
    public string DisplayName { get; }

    /// <summary>The last received state, or null while disconnected.</summary>
    public BridgeState? State => _state;

    public bool OwnsSession(string? sessionId) =>
        sessionId != null && _sessionIdParts.Any(part => sessionId.Contains(part, StringComparison.OrdinalIgnoreCase));

    public async Task RunAsync(CancellationToken token)
    {
        while (!token.IsCancellationRequested)
        {
            try
            {
                await ConnectAndReceiveAsync(token);
            }
            catch (Exception ex) when (ex is WebSocketException or OperationCanceledException or IOException)
            {
                // the player isn't running or was closed
            }
            catch (Exception ex)
            {
                Logger.Warn(ex, "Media bridge connection to {App} failed", App);
            }

            if (_state != null)
            {
                Logger.Info("Media bridge disconnected from {App}", App);
                _state = null;
                NotifyChanged();
            }

            try
            {
                await Task.Delay(ReconnectDelay, token);
            }
            catch (OperationCanceledException)
            {
                return;
            }
        }
    }

    private async Task ConnectAndReceiveAsync(CancellationToken token)
    {
        using var socket = new ClientWebSocket();
        socket.Options.Proxy = null; // it's always on this PC
        await socket.ConnectAsync(_uri, token);
        _socket = socket;

        try
        {
            Logger.Info("Media bridge connected to {App}", App);

            var buffer = new byte[4096];
            using var message = new MemoryStream();
            while (true)
            {
                var result = await socket.ReceiveAsync(buffer.AsMemory(), token);
                if (result.MessageType == WebSocketMessageType.Close) return;

                message.Write(buffer, 0, result.Count);
                if (message.Length > MaxMessageSize) return;
                if (!result.EndOfMessage) continue;

                HandleMessage(message.GetBuffer().AsSpan(0, (int)message.Length));
                message.SetLength(0);
            }
        }
        finally
        {
            _socket = null;
        }
    }

    private void HandleMessage(ReadOnlySpan<byte> json)
    {
        BridgeState? state;
        try
        {
            state = JsonSerializer.Deserialize<BridgeState>(json, JsonOptions);
        }
        catch (JsonException ex)
        {
            Logger.Warn(ex, "Ignored an invalid media bridge message from {App}", App);
            return;
        }

        if (state?.Type != "state" || state.App != App || state == _state) return;

        _state = state;
        NotifyChanged();
    }

    private void NotifyChanged()
    {
        try
        {
            Changed?.Invoke(this);
        }
        catch (Exception ex)
        {
            Logger.Error(ex, "Failed to handle a media bridge update from {App}", App);
        }
    }

    /// <returns>Whether the command was sent.</returns>
    public async Task<bool> SendAsync(string action, double value = 0)
    {
        byte[] message = JsonSerializer.SerializeToUtf8Bytes(new { type = "command", action, value });

        await _sendLock.WaitAsync();
        try
        {
            if (_socket is not { State: WebSocketState.Open } socket) return false;

            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            await socket.SendAsync(message, WebSocketMessageType.Text, true, timeout.Token);
            return true;
        }
        catch (Exception ex) when (ex is WebSocketException or OperationCanceledException or ObjectDisposedException or InvalidOperationException)
        {
            Logger.Warn(ex, "Failed to send {Action} to {App}", action, App);
            return false;
        }
        finally
        {
            _sendLock.Release();
        }
    }
}

/// <summary>
/// Connects to Pear Desktop and VacuumTube for what Windows' media controls don't offer: likes and SponsorBlock.
/// Their state is also a fallback for when Windows has no media session for them.
/// </summary>
public sealed class WebSocketBridgeService : IDisposable
{
    private readonly CancellationTokenSource _cts = new();

    public IReadOnlyList<BridgeClient> Clients { get; } =
    [
        new("pear-desktop", "YouTube Music", 9864, "youtube-music", "YouTube Music", "pear-desktop"),
        new("vacuumtube", "VacuumTube", 9865, "VacuumTube"),
    ];

    /// <inheritdoc cref="BridgeClient.Changed"/>
    public event Action<BridgeClient>? Changed;

    public void Start()
    {
        foreach (var client in Clients)
        {
            client.Changed += c => Changed?.Invoke(c);
            _ = Task.Run(() => client.RunAsync(_cts.Token));
        }
    }

    /// <summary>Finds the connected player that a Windows media session belongs to.</summary>
    public BridgeClient? FindForSession(string? sessionId) =>
        Clients.FirstOrDefault(client => client.State != null && client.OwnsSession(sessionId));

    public void Dispose() => _cts.Cancel();
}
