// Copyright (c) 2024-2026 The FluentFlyout Authors
// SPDX-License-Identifier: GPL-3.0-or-later

using FluentFlyout.Classes.Settings;
using FluentFlyoutWPF.Classes;
using FluentFlyoutWPF.Classes.Services;
using System.IO;
using System.Net.Http;
using System.Windows;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Windows.Media.Control;

namespace FluentFlyoutWPF;

// Likes, SponsorBlock and fallback metadata from Pear Desktop and VacuumTube, scrolling on the taskbar for volume,
// and hovering over the taskbar widget for the flyout
public partial class MainWindow
{
    private const float TaskbarScrollVolumeStep = 0.02f; // per wheel notch, same as the taskbar widget
    private const int BridgeButtonsWidth = 72;

    private static readonly HttpClient BridgeArtworkClient = new()
    {
        Timeout = TimeSpan.FromSeconds(10),
        MaxResponseContentBufferSize = 10 * 1024 * 1024
    };

    private readonly WebSocketBridgeService _bridge = new();
    private TaskbarScrollHook? _taskbarScrollHook;
    private int _pendingTaskbarScroll;

    private const int HoverOpenDelay = 250; // so passing over the widget doesn't open it
    private const int HoverCloseDelay = 600; // enough to move from the widget to the flyout
    private bool _openedByHover;

    private bool _bridgeButtonsVisible;
    private string? _bridgeArtworkUrl;
    private BitmapImage? _bridgeArtwork;
    private (BridgeClient? Client, string? Title, string? Artist, string? Artwork, bool IsPlaying) _lastFallback;

    private void InitializeMediaBridge()
    {
        _bridge.Changed += _ => Dispatcher.BeginInvoke(OnBridgeChanged);
        _bridge.Start();

        _taskbarScrollHook = new TaskbarScrollHook(
            () => SettingsManager.Current.TaskbarScrollVolumeEnabled,
            OnTaskbarScroll);
        _taskbarScrollHook.Start();
    }

    private void DisposeMediaBridge()
    {
        _bridge.Dispose();
        _taskbarScrollHook?.Dispose();
    }

    #region Taskbar scrolling

    // runs on the hook thread; fast scrolling is added up instead of queueing every event
    private void OnTaskbarScroll(int delta)
    {
        if (Interlocked.Add(ref _pendingTaskbarScroll, delta) == delta)
            Dispatcher.BeginInvoke(ApplyTaskbarScroll);
    }

    private void ApplyTaskbarScroll()
    {
        int delta = Interlocked.Exchange(ref _pendingTaskbarScroll, 0);
        if (delta == 0 || volumeMixerWindow?.ViewModel is not { } viewModel) return;

        try
        {
            viewModel.SyncMasterFromDevice(); // it may have been changed elsewhere since the last poll
            if (viewModel.TryAdjustMasterVolume(delta / 120f * TaskbarScrollVolumeStep)
                && SettingsManager.Current.VolumeControlEnabled)
                volumeMixerWindow.ShowFlyout();
        }
        catch (Exception ex)
        {
            Logger.Error(ex, "Failed to change the volume by scrolling on the taskbar");
        }
    }

    #endregion

    #region Taskbar widget hovering

    private bool IsHoveringTaskbarWidget() =>
        SettingsManager.Current.TaskbarWidgetHoverFlyoutEnabled && taskbarWindow?.Widget.IsMouseOver == true;

    /// <summary>Called when the cursor enters the widget, so a flyout that was closed by clicking stays closed.</summary>
    internal async void OnTaskbarWidgetHovered()
    {
        if (!SettingsManager.Current.TaskbarWidgetHoverFlyoutEnabled) return;

        await Task.Delay(HoverOpenDelay);
        if (IsHoveringTaskbarWidget() && !IsFlyoutShown)
            ShowMediaFlyout(byHover: true);
    }

    #endregion

    #region Bridged players

    /// <summary>
    /// The bridged player to show when Windows has no media session to show. A player that has a session
    /// but isn't shown was filtered out by the user, so it's never used here.
    /// </summary>
    private BridgeClient? GetFallbackBridge()
    {
        var candidates = _bridge.Clients
            .Where(client => !string.IsNullOrEmpty(client.State?.Title)
                && IsBridgeAllowed(client)
                && !mediaManager.CurrentMediaSessions.Values.Any(session => client.OwnsSession(session.Id)))
            .ToList();

        return candidates.FirstOrDefault(client => client.State?.IsPlaying == true) ?? candidates.FirstOrDefault();
    }

    private static bool IsBridgeAllowed(BridgeClient client)
    {
        if (!SettingsManager.Current.AppFilteringEnabled) return true;

        bool blacklist = SettingsManager.Current.AppFilteringMode == 0;
        var entries = blacklist ? SettingsManager.Current.BlockedApps : SettingsManager.Current.AllowedApps;
        bool listed = entries?.Any(entry => MatchesFilterEntry(entry, client.DisplayName, client.App)) == true;
        return listed != blacklist;
    }

    /// <summary>The bridged player behind what the flyout shows, if any.</summary>
    private BridgeClient? GetActiveBridge() =>
        GetActiveMediaSession() is { } session ? _bridge.FindForSession(session.Id) : GetFallbackBridge();

    private static async Task<bool> TryBridgeCommandAsync(BridgeClient? client, string action, double value = 0) =>
        client != null && await client.SendAsync(action, value);

    private void OnBridgeChanged()
    {
        if (_isCleaningUp) return;

        if (GetActiveMediaSession() == null)
            UpdateFallback();

        if (IsFlyoutShown)
            UpdateBridgeButtons();
    }

    private bool IsFlyoutShown => Visibility == Visibility.Visible && !_isHiding;

    /// <summary>Shows the Like and Skip buttons while the flyout shows a connected player.</summary>
    private void UpdateBridgeButtons()
    {
        var state = GetActiveBridge()?.State;
        bool visible = state != null;

        ControlLike.Visibility = ControlSkipSegment.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;

        if (state != null)
        {
            SymbolLike.Filled = state.IsLiked;
            SymbolLike.Opacity = state.IsLiked ? 1 : 0.5;
            ControlLike.SetResourceReference(ToolTipProperty, state.IsLiked ? "MediaBridgeUnlike" : "MediaBridgeLike");

            ControlSkipSegment.IsEnabled = state.SponsorBlockActive;
            ControlSkipSegment.Opacity = state.SponsorBlockActive ? 1 : 0.35;
        }

        if (visible == _bridgeButtonsVisible) return;
        _bridgeButtonsVisible = visible;
        UpdateUILayout();

        // Resizing while hidden leaves the content clipped to the previous width, and measuring
        // is skipped for a size that was measured before, so a different one has to come first
        Dispatcher.BeginInvoke(() =>
        {
            Measure(new Size(Width + 1, Height));
            Measure(new Size(Width, Height));
        }, DispatcherPriority.Loaded);

        if (IsFlyoutShown)
        {
            // the width changed, so the flyout has to be placed again
            _isHiding = true;
            ShowMediaFlyout(forceShow: true, byHover: _openedByHover);
        }
    }

    private void Like_Click(object sender, RoutedEventArgs e) =>
        _ = TryBridgeCommandAsync(GetActiveBridge(), "toggleLike");

    private void SkipSegment_Click(object sender, RoutedEventArgs e) =>
        _ = TryBridgeCommandAsync(GetActiveBridge(), "skipSegment");

    #endregion

    #region Fallback without a Windows media session

    private void UpdateFallback()
    {
        var client = GetFallbackBridge();
        var state = client?.State;

        var current = (client, state?.Title, state?.Artist, state?.Artwork, state?.IsPlaying == true);
        if (current != _lastFallback)
        {
            _lastFallback = current;
            UpdateTaskbarWithoutSession();
        }
        else if (state != null)
        {
            UpdateTaskbarFallbackProgress(state);
        }

        if (state == null) return;

        _ = LoadBridgeArtworkAsync(state.Artwork);
        if (IsFlyoutShown)
            UpdateUIFromBridge(state);
    }

    /// <summary>Updates the taskbar widget when Windows has no media session to show.</summary>
    private void UpdateTaskbarWithoutSession()
    {
        if (GetFallbackBridge()?.State is not { } state)
        {
            taskbarWindow?.UpdateUi("-", "-", null, GlobalSystemMediaTransportControlsSessionPlaybackStatus.Closed);
            UpdateTaskbarPlaybackProgress();
            return;
        }

        var artwork = state.Artwork == _bridgeArtworkUrl ? _bridgeArtwork : null;
        var status = state.IsPlaying
            ? GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing
            : GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused;

        taskbarWindow?.UpdateUi(state.Title!, state.Artist ?? string.Empty, artwork, status);
        UpdateTaskbarFallbackProgress(state);
    }

    private void UpdateTaskbarFallbackProgress(BridgeState state) =>
        taskbarWindow?.UpdatePlaybackProgress(
            TimeSpan.FromSeconds(state.Progress),
            TimeSpan.FromSeconds(state.Duration),
            DateTimeOffset.Now,
            state.IsPlaying);

    private void UpdateUIFromBridge(BridgeState state)
    {
        UpdateBridgeButtons();
        UpdateMediaFlyoutCloseButtonVisibility();

        SongTitle.Text = state.Title;
        SongArtist.Text = state.Artist;
        SongInfoStackPanel.ToolTip = string.IsNullOrEmpty(state.Artist) ? state.Title : $"{state.Title}\n\n{state.Artist}";

        _songCover.Source = state.Artwork == _bridgeArtworkUrl ? _bridgeArtwork : null;
        SongImagePlaceholder.Visibility = SongImage.ImageSource == null ? Visibility.Visible : Visibility.Collapsed;
        BackgroundImageStyle1.Visibility = BackgroundImageStyle2.Visibility = BackgroundImageStyle3.Visibility = Visibility.Collapsed;

        SymbolPlayPause.Symbol = state.IsPlaying ? Wpf.Ui.Controls.SymbolRegular.Pause16 : Wpf.Ui.Controls.SymbolRegular.Play16;
        ControlPlayPause.IsEnabled = ControlBack.IsEnabled = ControlForward.IsEnabled = true;
        ControlPlayPause.Opacity = ControlBack.Opacity = ControlForward.Opacity = 1;

        bool hasDuration = state.Duration >= 1;
        if (_seekBarEnabled && _mediaSessionSupportsSeekbar != hasDuration)
        {
            _mediaSessionSupportsSeekbar = hasDuration;
            UpdateUILayout();
        }

        if (_seekBarEnabled && hasDuration && !_isDragging)
        {
            var duration = TimeSpan.FromSeconds(state.Duration);
            Seekbar.Maximum = duration.TotalSeconds;
            SeekbarMaxDuration.Text = duration.ToString(duration.Hours > 0 ? @"hh\:mm\:ss" : @"mm\:ss");
            UpdateSeekbarCurrentDuration(TimeSpan.FromSeconds(state.Progress));
        }

        // these need a media session, and UpdateUILayout may have just shown them
        ControlRepeat.Visibility = ControlShuffle.Visibility = MediaIdButton.Visibility = Visibility.Collapsed;
    }

    private async Task LoadBridgeArtworkAsync(string? url)
    {
        if (url == _bridgeArtworkUrl) return;
        _bridgeArtworkUrl = url;
        _bridgeArtwork = null;

        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps) return;

        try
        {
            byte[] bytes = await BridgeArtworkClient.GetByteArrayAsync(uri);
            if (url != _bridgeArtworkUrl) return; // another song started in the meantime

            using var stream = new MemoryStream(bytes);
            var image = new BitmapImage();
            image.BeginInit();
            image.CacheOption = BitmapCacheOption.OnLoad;
            image.DecodePixelWidth = 256;
            image.StreamSource = stream;
            image.EndInit();
            image.Freeze();
            _bridgeArtwork = image;
        }
        catch (Exception ex)
        {
            Logger.Warn(ex, "Failed to load the cover of a bridged player");
            return;
        }

        if (GetActiveMediaSession() != null || GetFallbackBridge()?.State is not { } state) return;

        UpdateTaskbarWithoutSession();
        if (IsFlyoutShown)
            UpdateUIFromBridge(state);
    }

    #endregion
}
