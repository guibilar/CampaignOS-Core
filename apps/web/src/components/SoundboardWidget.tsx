import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { ChevronDown, Pause, Play, Volume2, VolumeX, X } from "lucide-react";
import { Button, IconButton } from "@campaignos/ui";
import { useMutation } from "urql";

import {
  PauseSoundscapeChannelDocument,
  PlaySoundscapeChannelDocument,
} from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";
import { isWritingRole } from "../hooks/useCampaignRole";
import { useCampaignSoundscape } from "../hooks/useCampaignSoundscape";
import {
  formatPosition,
  hasEndedAt,
  positionSecondsAt,
} from "../lib/soundscape";
import type { SoundscapeChannelView } from "../lib/soundscape";
import { useTopSheetDrag } from "../hooks/useTopSheetDrag";
import { useYouTubePlayer } from "../lib/youtubePlayer";
import { effectiveVolume } from "../lib/soundscape";
import sheetStyles from "./MobileTopSheet.module.css";
import styles from "./SoundboardWidget.module.css";

export interface SoundboardWidgetProps {
  campaignId: string;
  role?: CampaignRole;
  variant?: "desktop" | "mobile";
  mobileOpen?: boolean;
  onMobileOpenChange?: (open: boolean) => void;
  onTrayVisibleChange?: (visible: boolean) => void;
}

export interface SoundboardWidgetHandle {
  expand: () => void;
  collapse: () => void;
}

/**
 * The campaign's soundscape, as every listener hears it.
 *
 * NOT a windowCatalog entry: DesktopBoard unmounts a minimized window's
 * content, which would tear down every audio element and cut the sound. This is mounted unconditionally in
 * CampaignDesktopPage instead, and its collapsed state moves it off-screen
 * rather than unmounting it.
 *
 * It renders controls, not the mix itself — the audio lives in the AudioMixer
 * behind useCampaignSoundscape, which owns the elements. The DM's library and
 * fader board is a separate, ordinary window (SoundboardWindow); this is the
 * always-present strip that every role gets.
 */
export const SoundboardWidget = forwardRef<
  SoundboardWidgetHandle,
  SoundboardWidgetProps
>(function SoundboardWidget(
  {
    campaignId,
    role,
    variant = "desktop",
    mobileOpen = false,
    onMobileOpenChange,
    onTrayVisibleChange,
  },
  ref,
) {
  const [collapsed, setCollapsed] = useState(true);
  // The one driving mount per campaign — see the `drive` option. This
  // component sits outside the window manager precisely so it is never
  // unmounted under a minimize, which is what makes it the only place that
  // can safely own the audio elements.
  const {
    channels,
    serverNowMs,
    currentServerNowMs,
    blocked,
    reportBlocked,
    joined,
    enableSound,
    master,
    setMaster,
    trimFor,
    setTrim,
  } = useCampaignSoundscape(campaignId, { drive: true });

  const [, playChannel] = useMutation(PlaySoundscapeChannelDocument);
  const [, pauseChannel] = useMutation(PauseSoundscapeChannelDocument);
  // A one-shot that ran out is still PLAYING as stored; its button offers
  // Play (the server restarts it from the top), not a Pause of silence.
  const audible = (channel: SoundscapeChannelView) =>
    channel.state === "PLAYING" && !hasEndedAt(channel, serverNowMs);

  // At most one YouTube channel exists per campaign (the domain enforces it),
  // so a single player suffices. The mixer deliberately ignores YOUTUBE
  // channels: an iframe is not an HTMLAudioElement, and this is the half that
  // drives it.
  const youtubeContainerRef = useRef<HTMLDivElement>(null);
  const youtubeChannel = channels.find(
    (channel) => channel.source === "YOUTUBE",
  );
  // Not built until the listener has opted in, so a soundscape they never
  // joined costs them no request to youtube.com — the same gate `joined` puts
  // in front of every upload channel's audio element, applied to the half the
  // mixer does not own.
  // The table's playhead for the YouTube channel, read fresh on every ask. The
  // player wraps it by the video's real length — which only it learns — when
  // a loop restarts or a late joiner's start position lies past the end.
  const youtubeChannelRef = useRef(youtubeChannel);
  useEffect(() => {
    youtubeChannelRef.current = youtubeChannel;
  });
  const youtubeTargetPosition = useCallback(() => {
    const channel = youtubeChannelRef.current;
    return channel ? positionSecondsAt(channel, currentServerNowMs()) : 0;
  }, [currentServerNowMs]);
  const youtube = useYouTubePlayer(youtubeContainerRef, {
    enabled: joined && Boolean(youtubeChannel),
    onBlocked: reportBlocked,
    loop: youtubeChannel?.loop ?? false,
    getTargetPosition: youtubeTargetPosition,
  });
  const youtubeVideoId = youtubeChannel?.videoId ?? null;
  const youtubeState = youtubeChannel?.state ?? null;
  const youtubeVolume = youtubeChannel
    ? effectiveVolume(
        youtubeChannel.mixVolume,
        trimFor(youtubeChannel.id),
        master,
      )
    : 0;

  // The server's anchor for this channel. `offsetSeconds` is only what was
  // banked before the current run, so on its own it is NOT where the video
  // should be — a channel playing for ten minutes still reports the offset it
  // was paused at. Both halves are tracked so a re-anchor (a seek, or a replay
  // that resets the offset) re-runs the effect below.
  const youtubeOffsetSeconds = youtubeChannel?.offsetSeconds ?? 0;
  const youtubeStartedAt = youtubeChannel?.startedAt ?? null;

  // Every effect below takes `currentServerNowMs()` rather than the payload's
  // own instant. They no longer fire only when a payload lands — `joined` is a
  // dependency now, and that flips on a click — so an instant frozen at the
  // last mutation would load a video minutes behind the table for exactly the
  // listener this gate exists to serve. Same reasoning, and the same fix, the
  // mixer's reconcile arrived at.
  useEffect(() => {
    if (!joined || !youtubeVideoId || !youtubeChannel) {
      youtube.pause();
      return;
    }

    // The DERIVED playhead, not the banked offset — the same value the mixer
    // gives an upload channel. Loading at `offsetSeconds` restarted a
    // long-running video from wherever it was last paused (usually zero) for
    // anyone who joined or reloaded mid-scene, which is precisely the
    // rejoin-the-soundscape property this feature is built on.
    //
    // loadVideo queues internally until the player fires onReady, so this
    // needs no boot-state handling of its own.
    youtube.loadVideo(
      youtubeVideoId,
      positionSecondsAt(youtubeChannel, currentServerNowMs()),
    );
    // Only a genuinely new video — or a listener joining — should load.
    // Re-anchoring an already-loaded one is the next effect's job; reloading
    // there would restart playback from scratch on every seek.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeVideoId, joined]);

  // Re-anchor without reloading. Keyed on the server's own anchor rather than
  // on the derived position, so this fires exactly when the Storyteller moves
  // the playhead (seek, or a replay that zeroes the offset) and not otherwise.
  useEffect(() => {
    if (!joined || !youtubeVideoId || !youtubeChannel) {
      return;
    }

    youtube.seekTo(positionSecondsAt(youtubeChannel, currentServerNowMs()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeVideoId, youtubeOffsetSeconds, youtubeStartedAt, joined]);

  useEffect(() => {
    if (!youtubeVideoId) {
      return;
    }

    // Not joined is not "paused for me": it is this listener never having
    // asked to hear the table at all. Nothing starts until they do.
    if (joined && youtubeState === "PLAYING") {
      youtube.play();
    } else {
      youtube.pause();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeVideoId, youtubeState, joined]);

  useEffect(() => {
    youtube.setVolume(youtubeVolume);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeVolume]);

  /**
   * Opting in, for both halves of the mix at once.
   *
   * The hook's `enableSound` unlocks the mixer's audio elements; a YouTube
   * channel is an iframe the mixer never touches, so it needs starting here.
   * Called from the click handler rather than left to the effect above,
   * because a gesture only counts while the click is being handled and an
   * effect that runs a tick later may already be outside that window. The
   * effect still runs and converges on the same state; this is what makes the
   * browser accept it. Where it does not — a player that has to boot first —
   * the settle check in useYouTubePlayer reports the block and the prompt
   * comes back for a second press.
   */
  function handleEnableSound() {
    enableSound();

    if (youtubeChannel?.state === "PLAYING") {
      youtube.play();
    }
  }

  const isWriter = isWritingRole(role);
  const expanded = variant === "mobile" ? mobileOpen : !collapsed;

  function openPanel() {
    if (variant === "mobile") {
      onMobileOpenChange?.(true);
    } else {
      setCollapsed(false);
    }
  }

  function closePanel() {
    if (variant === "mobile") {
      onMobileOpenChange?.(false);
    } else {
      setCollapsed(true);
    }
  }

  useImperativeHandle(ref, () => ({ expand: openPanel, collapse: closePanel }));

  // A real element, not the `{ current: null }` literal this used to pass:
  // useTopSheetDrag measures the panel to derive its commit threshold and
  // moves it imperatively while the finger is down, and returns before
  // creating a gesture when the ref is empty. With a null ref the header's
  // handleProps were inert and the sheet could only be dismissed by its X.
  const sheetPanelRef = useRef<HTMLDivElement>(null);

  const sheetDrag = useTopSheetDrag({
    open: variant === "mobile" && expanded,
    onOpenChange: (open) => (open ? openPanel() : closePanel()),
    panelRef: sheetPanelRef,
    enabled: variant === "mobile",
  });

  // Audible, not merely stored as PLAYING: a finished one-shot stays PLAYING
  // forever, and offering "Join the mix" for a silent mix promised nothing.
  const anyPlaying = channels.some(audible);
  // Silent for either reason: the listener has not opted in, or the browser
  // wants a gesture. One control clears both (see enableSound) — two would
  // let someone press "join" and still hear nothing.
  const silent = !joined || blocked;
  // Only worth prompting about when there is actually something to hear.
  // A campaign with nothing playing needs no "turn sound on" banner.
  const offerSound = silent && anyPlaying;

  // A writer needs a way in even before anything is playing, so they can open
  // the board; everyone else only gets a tray icon once there is something in
  // the mix. `offerSound` was a third term here, left over from the version
  // that keyed the prompt off `blocked` alone — that could be true with an
  // empty mix, so the clause did real work. This one cannot: it requires
  // `anyPlaying`, which already implies a non-empty `channels`, so it only
  // restated the first term.
  const trayVisible = !expanded && (channels.length > 0 || isWriter);

  useEffect(() => {
    onTrayVisibleChange?.(trayVisible);
    // onTrayVisibleChange is re-created every render on the caller's side;
    // only a genuine change should notify. Same convention as TimerTrayWidget.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trayVisible]);

  const body = (
    <div className={styles.body}>
      {offerSound ? (
        <Button variant="primary" fullWidth onClick={handleEnableSound}>
          {/* Two reasons, two readings. "Join the mix" is the honest one for
              a listener who simply hasn't opted in — something is already
              playing at this table and they can choose to hear it. Once
              they have opted in and the browser is the thing refusing,
              "Enable sound" describes what the click actually does. */}
          {joined ? "🔊 Enable sound" : "🔊 Join the mix"}
        </Button>
      ) : null}

      <div className={styles.masterRow}>
        <IconButton
          icon={master === 0 ? VolumeX : Volume2}
          label={master === 0 ? "Unmute" : "Mute"}
          variant="ghost"
          onClick={() => setMaster(master === 0 ? 1 : 0)}
        />
        <input
          className={styles.slider}
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={master}
          aria-label="Master volume"
          onChange={(event) => setMaster(Number(event.target.value))}
        />
      </div>

      {channels.length === 0 ? (
        <p className={styles.empty}>Nothing playing.</p>
      ) : (
        <ul className={styles.channels}>
          {channels.map((channel) => (
            <li key={channel.id} className={styles.channel}>
              {/* title, because the label ellipsises: at 320px a couple of
                  long uploads truncate to the same opening words and there
                  was no way back to the full name. The row's buttons already
                  carry it in their aria-label, so this is the pointer half. */}
              <span className={styles.label} title={channel.label}>
                {channel.label}
              </span>
              <span className={styles.position}>
                {formatPosition(positionSecondsAt(channel, serverNowMs))}
              </span>
              {isWriter ? (
                <IconButton
                  icon={audible(channel) ? Pause : Play}
                  label={
                    audible(channel)
                      ? `Pause ${channel.label}`
                      : `Play ${channel.label}`
                  }
                  variant="ghost"
                  onClick={() => {
                    if (audible(channel)) {
                      void pauseChannel({ id: channel.id });
                      return;
                    }

                    // Pressing play joins the mix too. Loading the page is not
                    // a request to hear anything — which is the whole reason
                    // `joined` starts false — but deliberately starting a
                    // channel is, and the Storyteller who did it should not
                    // have to hunt for a second control to hear what they just
                    // started. It is also the browser's kind of consent: this
                    // is a real user gesture, so it is the moment an autoplay
                    // block can actually be cleared.
                    //
                    // Called before the mutation and not from its `.then`: the
                    // gesture only counts while the click is still being
                    // handled, and a promise resolving a round-trip later is
                    // long past that. The mix this unlocks against is the one
                    // already on screen; the channel just started arrives over
                    // the subscription and reconciles on its own.
                    handleEnableSound();
                    void playChannel({ id: channel.id });
                  }}
                />
              ) : null}
              <input
                className={styles.slider}
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={trimFor(channel.id)}
                aria-label={`${channel.label} volume for me`}
                onChange={(event) =>
                  setTrim(channel.id, Number(event.target.value))
                }
              />
            </li>
          ))}
        </ul>
      )}
      {/* Sticky, so it pins to the bottom of the scroll port while there is
          more below and comes to rest at the true end of the list otherwise —
          where it paints surface over surface and disappears. Doubles as the
          end padding: Chromium drops a flex scroll container's
          padding-block-end at the end of its scroll range, which is why the
          last fader used to sit flush against the sheet's rounded edge. */}
      <div className={styles.scrollFade} aria-hidden="true" />
    </div>
  );

  const wrapperClass =
    variant === "mobile"
      ? `${sheetStyles.panel} ${styles.sheetPanel}`
      : expanded
        ? styles.panel
        : styles.hidden;

  return (
    <>
      {/* One wrapper, always rendered: only its className changes across
          states and variants, so React never remounts the subtree. The audio
          elements live outside React entirely (in the mixer), but the
          collapsed state still uses off-screen positioning rather than
          display:none, which some browsers treat as grounds to pause media. */}
      {/* Always mounted and never conditionally rendered: tearing this down
          would destroy the YT.Player and stop the audio. It lives outside the
          collapsible panel entirely and is kept off-screen — the channel is
          audio-only by design, so there is nothing to look at. */}
      <div
        key="youtube"
        ref={youtubeContainerRef}
        className={styles.youtubeHost}
        aria-hidden="true"
      />
      <div
        key="panel"
        ref={sheetPanelRef}
        className={wrapperClass}
        data-open={variant === "mobile" ? expanded : undefined}
        role={variant === "mobile" ? "dialog" : undefined}
        aria-label={variant === "mobile" ? "Soundboard" : undefined}
        aria-hidden={variant === "mobile" ? !expanded : undefined}
        // The mobile sheet's contents stay mounted while it is closed — only
        // a transform moves it off-screen — so aria-hidden alone left nine
        // controls in the tab order behind an invisible dialog, which is both
        // an ARIA violation (aria-hidden with focusable descendants) and a
        // keyboard user's first Tab landing somewhere they cannot see. inert
        // takes the subtree out of focus and the a11y tree without
        // display:none, so the media-pause reasoning on .hidden still holds.
        inert={variant === "mobile" ? !expanded : undefined}
      >
        {variant === "mobile" ? (
          <>
            <div
              className={`${sheetStyles.header} ${styles.sheetHeader}`}
              {...sheetDrag.handleProps}
            >
              <h2 className={sheetStyles.title}>Soundscape</h2>
              <IconButton
                label="Close soundboard"
                icon={X}
                onClick={closePanel}
              />
            </div>
            {body}
            {/* The pull affordance every other top sheet has, and the second
                drag surface for closing one. Same element and same props
                MobileTopSheet renders. */}
            <div
              className={sheetStyles.grabHandle}
              {...sheetDrag.handleProps}
            />
          </>
        ) : expanded ? (
          <div className={styles.panelChrome}>
            <div className={styles.chromeRow}>
              <span className={styles.panelTitle}>Soundscape</span>
              <IconButton
                icon={ChevronDown}
                label="Collapse soundboard"
                variant="ghost"
                size={14}
                onClick={closePanel}
              />
            </div>
            {body}
          </div>
        ) : null}
      </div>
      {variant === "mobile" ? (
        <div
          key="backdrop"
          className={sheetStyles.backdrop}
          data-open={expanded}
          aria-hidden="true"
          onClick={closePanel}
        />
      ) : null}
    </>
  );
});
