import { useState } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  Button,
  Checkbox,
  EmptyState,
  FilePickerButton,
  IconButton,
  Input,
  Meter,
} from "@campaignos/ui";
import type { MeterBand } from "@campaignos/ui";
import { useMutation, useQuery } from "urql";

import {
  AddSoundscapeChannelDocument,
  CampaignAudioLibraryUsageDocument,
  CampaignAudioTracksDocument,
  ClearSoundscapeDocument,
  DeleteAudioTrackDocument,
  RemoveSoundscapeChannelDocument,
  RenameAudioTrackDocument,
  SeekSoundscapeChannelDocument,
  UpdateSoundscapeChannelDocument,
  UploadAudioTrackDocument,
} from "../gql/graphql";
import { useCampaignContext } from "../lib/CampaignContext";
import { useCampaignSoundscape } from "../hooks/useCampaignSoundscape";
import { useCommittedSlider } from "../hooks/useCommittedSlider";
import { formatGraphQLError } from "../lib/graphqlError";
import { formatPosition, positionSecondsAt } from "../lib/soundscape";
import type { SoundscapeChannelView } from "../lib/soundscape";
import {
  ACCEPTED_AUDIO_TYPES,
  FULL_LIBRARY_BYTES_MESSAGE,
  FULL_LIBRARY_COUNT_MESSAGE,
  OVERSIZE_AUDIO_MESSAGE,
  MAX_AUDIO_UPLOAD_BYTES,
  readAudioDuration,
} from "../lib/audioUploads";
import { formatBytes } from "../lib/formatBytes";
import { parseYoutubeVideoId } from "../lib/youtubeUrl";
import styles from "./SoundboardWindow.module.css";

/**
 * The Storyteller's soundboard: the campaign's track library, and the faders
 * for the mix built out of it.
 *
 * An ordinary windowCatalog entry, unlike SoundboardWidget. It owns no audio
 * elements — every control here is a mutation, and the sound itself is driven
 * by the always-mounted widget — so DesktopBoard unmounting this on minimize
 * costs nothing but the scroll position.
 *
 * That is what the read-only `drive: false` below enforces. It used to be only
 * a claim in this comment: the hook built a mixer for every caller, so simply
 * opening this window put a second element on every channel — doubling the
 * sound, and replaying the mix each time a minimize unmounted and reopened it.
 */
/**
 * How full the library is, as a band on the shared gauge ramp.
 *
 * The worse of the two ratios wins, because either one alone is enough to
 * refuse the next upload — a campaign at 50 tracks and 3MB is just as full as
 * one at 3 tracks and 250MB. Same shape as `meterBandFor` for timers.
 */
function usageBand(fraction: number): MeterBand {
  if (fraction >= 1) {
    return "spent";
  }

  if (fraction >= 0.9) {
    return "critical";
  }

  return fraction >= 0.75 ? "wounded" : "healthy";
}

interface InlineRenameProps {
  value: string;
  label: string;
  onCommit: (name: string) => void;
  onCancel: () => void;
}

/**
 * The rename half of a row: an input and its two verbs.
 *
 * Same shape LayoutPresetsWindow uses — Enter and the check commit, Escape
 * and the cross back out — because a second idiom for the same interaction is
 * a thing to learn rather than a thing to recognise.
 */
function InlineRename({ value, label, onCommit, onCancel }: InlineRenameProps) {
  const [draft, setDraft] = useState(value);

  // An empty name is not a rename, and both the domain and the server refuse
  // it; catching it here keeps a stray Enter from being a round trip.
  const commit = () => (draft.trim() ? onCommit(draft.trim()) : onCancel());

  return (
    <>
      <Input
        className={styles.rename}
        aria-label={label}
        value={draft}
        autoFocus
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }

          if (event.key === "Escape") {
            // Claimed, so the window does not close on it too.
            event.preventDefault();
            onCancel();
          }
        }}
      />
      <IconButton icon={Check} label={`Save ${label}`} onClick={commit} />
      <IconButton icon={X} label="Cancel rename" onClick={onCancel} />
    </>
  );
}

interface MixChannelRowProps {
  channel: SoundscapeChannelView;
  serverNowMs: number;
  onSetVolume: (mixVolume: number) => Promise<void>;
  onSeek: (positionSeconds: number) => Promise<void>;
  onToggleLoop: (loop: boolean) => void;
  onRename: (label: string) => void;
  onRemove: () => void;
}

/**
 * One layer of the mix, with the controls that belong to the table rather
 * than to a listener: the level everyone hears it at, whether it loops, where
 * its playhead sits, and whether it is in the mix at all.
 *
 * Its own component because both sliders need `useCommittedSlider`, and hooks
 * cannot be called from inside a map.
 */
function MixChannelRow({
  channel,
  serverNowMs,
  onSetVolume,
  onSeek,
  onToggleLoop,
  onRename,
  onRemove,
}: MixChannelRowProps) {
  const [renaming, setRenaming] = useState(false);
  const fader = useCommittedSlider(channel.mixVolume, onSetVolume);
  const duration = channel.durationSeconds;
  const scrubber = useCommittedSlider(
    positionSecondsAt(channel, serverNowMs),
    onSeek,
  );

  return (
    <li className={styles.channel}>
      {renaming ? (
        <InlineRename
          value={channel.label}
          label={`Rename ${channel.label} in the mix`}
          onCommit={(label) => {
            onRename(label);
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      ) : (
        <>
          {/* title, because the label ellipsises — at the window's
              200px minimum width a name renders as "Ta…". */}
          <span className={styles.channelLabel} title={channel.label}>
            {channel.label}
          </span>
          {/* A channel's label is its own, copied from the track when it was
              added rather than joined on read, so renaming the library track
              deliberately does not retitle it. This is the other half of
              that: the Storyteller labels the layer for the scene it is in —
              "Rain — the docks" over a library track called "rain_loop". */}
          <IconButton
            icon={Pencil}
            label={`Rename ${channel.label} in the mix`}
            variant="ghost"
            onClick={() => setRenaming(true)}
          />
        </>
      )}
      {/* The design system's Checkbox rather than a bare input:
          this was the only raw type="checkbox" left in apps/web,
          which is why it came out as 13×13 of native chrome with
          no themed fill and no touch floor. The "row" variant is
          the unadorned one, and it grows to 44px under a coarse
          pointer. */}
      <Checkbox
        variant="row"
        className={styles.loop}
        label="Loop"
        checked={channel.loop}
        onChange={(event) => onToggleLoop(event.target.checked)}
      />
      <IconButton
        icon={Trash2}
        label={`Remove ${channel.label} from the mix`}
        variant="ghost"
        onClick={onRemove}
      />
      <input
        className={styles.fader}
        type="range"
        min={0}
        max={1}
        step={0.01}
        aria-label={`${channel.label} level for the table`}
        {...fader}
      />
      {/* No scrubber for a YouTube channel: the server never learns a video's
          length, so `durationSeconds` is null and there is no end to scrub
          against. Play, pause and level still apply — it is the bed, not a
          cue. */}
      {duration === null || duration === undefined ? null : (
        <div className={styles.transport}>
          <input
            className={styles.scrubber}
            type="range"
            min={0}
            max={duration}
            step={1}
            aria-label={`${channel.label} position for the table`}
            {...scrubber}
          />
          <span className={styles.position}>
            {formatPosition(scrubber.value)} / {formatPosition(duration)}
          </span>
        </div>
      )}
    </li>
  );
}

interface LibraryUsageProps {
  usage: {
    trackCount: number;
    totalBytes: number;
    maxTracks: number;
    maxBytes: number;
  };
}

/**
 * What is left of the campaign's library allowance.
 *
 * Both halves are capped and either can be the one that bites, so both are
 * stated and the gauge shows whichever is closer to the line. Until this
 * existed a Storyteller met the limit only as an error on the upload that
 * crossed it, having already waited for the bytes to go up.
 */
function LibraryUsage({ usage }: LibraryUsageProps) {
  const byCount = usage.maxTracks > 0 ? usage.trackCount / usage.maxTracks : 0;
  const byBytes = usage.maxBytes > 0 ? usage.totalBytes / usage.maxBytes : 0;
  const fraction = Math.max(byCount, byBytes);
  const reading = `${usage.trackCount} of ${usage.maxTracks} tracks · ${formatBytes(usage.totalBytes)} of ${formatBytes(usage.maxBytes)}`;

  return (
    <div className={styles.usage}>
      <Meter
        fraction={fraction}
        band={usageBand(fraction)}
        label="Library allowance"
        // The bar discloses a percentage; the reading beside it is the part
        // anyone acts on, so that is what gets announced.
        valueText={reading}
      />
      <span className={styles.usageReading}>{reading}</span>
    </div>
  );
}

interface LibraryTrackRowProps {
  name: string;
  atCapacity: boolean;
  capacityHint: string;
  onAdd: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}

/** One track in the library, with the three things that can be done to it. */
function LibraryTrackRow({
  name,
  atCapacity,
  capacityHint,
  onAdd,
  onRename,
  onDelete,
}: LibraryTrackRowProps) {
  const [renaming, setRenaming] = useState(false);

  return (
    <li className={styles.track}>
      {renaming ? (
        <InlineRename
          value={name}
          label={`Rename ${name}`}
          onCommit={(next) => {
            onRename(next);
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      ) : (
        <>
          <span className={styles.trackName} title={name}>
            {name}
          </span>
          <IconButton
            icon={Pencil}
            label={`Rename ${name}`}
            variant="ghost"
            onClick={() => setRenaming(true)}
          />
          <IconButton
            icon={Plus}
            label={`Add ${name} to the mix`}
            variant="ghost"
            disabled={atCapacity}
            // IconButton titles itself from `label`; spreading an
            // undefined title would clear that, so both branches are
            // spelled out.
            title={atCapacity ? capacityHint : `Add ${name} to the mix`}
            onClick={onAdd}
          />
          <IconButton
            icon={Trash2}
            label={`Delete ${name} from the library`}
            variant="ghost"
            onClick={onDelete}
          />
        </>
      )}
    </li>
  );
}

export function SoundboardWindow() {
  const { campaignId } = useCampaignContext();
  const { channels, maxChannels, serverNowMs } = useCampaignSoundscape(
    campaignId,
    { drive: false },
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [youtubeUrl, setYoutubeUrl] = useState("");

  const [{ data: library, error: libraryError }, refetchLibrary] = useQuery({
    query: CampaignAudioTracksDocument,
    variables: { campaignId },
    requestPolicy: "cache-and-network",
  });

  // The allowance, so the headroom is visible before an upload is refused
  // rather than after — which is the reason the query exists and the reason
  // it is gated on MANAGE_SOUNDSCAPE, exactly this window's tier.
  const [{ data: usageData }, refetchUsage] = useQuery({
    query: CampaignAudioLibraryUsageDocument,
    variables: { campaignId },
    requestPolicy: "cache-and-network",
  });

  const [, uploadTrack] = useMutation(UploadAudioTrackDocument);
  const [, renameTrack] = useMutation(RenameAudioTrackDocument);
  const [, deleteTrack] = useMutation(DeleteAudioTrackDocument);
  const [, addChannel] = useMutation(AddSoundscapeChannelDocument);
  const [, updateChannel] = useMutation(UpdateSoundscapeChannelDocument);
  const [, seekChannel] = useMutation(SeekSoundscapeChannelDocument);
  const [, removeChannel] = useMutation(RemoveSoundscapeChannelDocument);
  const [, clearMix] = useMutation(ClearSoundscapeDocument);

  const tracks = library?.campaignAudioTracks ?? [];
  const atCapacity = maxChannels > 0 && channels.length >= maxChannels;
  // One sentence, two places: the hint under the Mix section, and a tooltip on
  // every control it disables. The controls it explains live in the Library
  // and YouTube sections below, so in a scrolled window the hint alone was
  // routinely off-screen by the time you reached a greyed-out button.
  const capacityHint = `The mix is full (${maxChannels} channels). Remove one to add another.`;

  const usage = usageData?.campaignAudioLibraryUsage;

  async function handleUpload(file: File): Promise<void> {
    setError(null);

    if (file.size > MAX_AUDIO_UPLOAD_BYTES) {
      setError(OVERSIZE_AUDIO_MESSAGE);
      return;
    }

    // Refused here rather than after 15MB has gone up the wire. The server
    // remains the authority and checks both caps again — including against
    // the bytes it actually wrote — so this is a courtesy, not a guard.
    if (usage) {
      if (usage.trackCount >= usage.maxTracks) {
        setError(FULL_LIBRARY_COUNT_MESSAGE);
        return;
      }

      if (usage.totalBytes + file.size > usage.maxBytes) {
        setError(FULL_LIBRARY_BYTES_MESSAGE);
        return;
      }
    }

    setBusy(true);
    try {
      // Read locally rather than server-side: decoding the container on the
      // API just to learn a number used for loop maths and a progress bar is
      // a dependency this does not need. The domain bounds the claim.
      const durationSeconds = await readAudioDuration(file);
      const result = await uploadTrack({
        campaignId,
        file,
        durationSeconds,
      });

      if (result.error) {
        setError(formatGraphQLError(result.error) ?? "Couldn't upload.");
        return;
      }

      refreshLibrary();
    } catch {
      setError("Couldn't read that file as audio.");
    } finally {
      setBusy(false);
    }
  }

  /**
   * The library list and the allowance move together — every upload and
   * every delete changes both — so they are refetched together rather than
   * leaving the meter reading whatever it read before the change.
   */
  function refreshLibrary() {
    refetchLibrary({ requestPolicy: "network-only" });
    refetchUsage({ requestPolicy: "network-only" });
  }

  async function run(action: () => Promise<{ error?: unknown }>) {
    await runChecked(action);
  }

  // Resolves whether the action landed, so a caller holding input the user
  // typed can keep it when the server says no.
  async function runChecked(
    action: () => Promise<{ error?: unknown }>,
  ): Promise<boolean> {
    setError(null);
    const result = await action();

    if (result.error) {
      setError(
        formatGraphQLError(result.error as never) ?? "Something went wrong.",
      );
      return false;
    }
    return true;
  }

  return (
    <div className={styles.window}>
      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h3 className={styles.heading}>Mix</h3>
          {channels.length > 0 ? (
            <Button
              variant="secondary"
              onClick={() => run(() => clearMix({ campaignId }))}
            >
              Clear all
            </Button>
          ) : null}
        </header>

        {channels.length === 0 ? (
          <p className={styles.hint}>
            Nothing in the mix. Add a track from the library below.
          </p>
        ) : (
          <ul className={styles.channels}>
            {channels.map((channel) => (
              <MixChannelRow
                key={channel.id}
                channel={channel}
                serverNowMs={serverNowMs}
                onSetVolume={(mixVolume) =>
                  run(() =>
                    updateChannel({ input: { id: channel.id, mixVolume } }),
                  )
                }
                onSeek={(positionSeconds) =>
                  run(() => seekChannel({ id: channel.id, positionSeconds }))
                }
                onToggleLoop={(loop) =>
                  run(() => updateChannel({ input: { id: channel.id, loop } }))
                }
                onRename={(label) =>
                  run(() => updateChannel({ input: { id: channel.id, label } }))
                }
                onRemove={() => run(() => removeChannel({ id: channel.id }))}
              />
            ))}
          </ul>
        )}
        {atCapacity ? <p className={styles.hint}>{capacityHint}</p> : null}
      </section>

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h3 className={styles.heading}>YouTube</h3>
        </header>
        {/* At most one, enforced server-side: two hidden players mixing at
            once is fragile in ways no client code could paper over. Audio
            only — the iframe never becomes visible. */}
        <div className={styles.youtubeRow}>
          <Input
            className={styles.youtubeInput}
            aria-label="YouTube URL"
            placeholder="Paste a YouTube URL"
            value={youtubeUrl}
            onChange={(event) => setYoutubeUrl(event.target.value)}
          />
          <Button
            variant="secondary"
            disabled={!youtubeUrl || atCapacity}
            title={atCapacity ? capacityHint : undefined}
            onClick={async () => {
              const parsed = parseYoutubeVideoId(youtubeUrl);

              if (!parsed.ok) {
                setError(parsed.error);
                return;
              }

              const added = await runChecked(() =>
                addChannel({
                  input: {
                    campaignId,
                    source: "YOUTUBE",
                    videoId: parsed.value,
                  },
                }),
              );
              // Kept on a refusal (a second YouTube channel, a mix that
              // filled up meanwhile): the error explains what to change, and
              // the pasted link shouldn't have to be found again.
              if (added) {
                setYoutubeUrl("");
              }
            }}
          >
            Add
          </Button>
        </div>
      </section>

      <section className={styles.section}>
        <header className={styles.sectionHeader}>
          <h3 className={styles.heading}>Library</h3>
          <FilePickerButton
            accept={ACCEPTED_AUDIO_TYPES}
            inputLabel="Upload an audio track"
            variant="secondary"
            disabled={busy}
            onFileSelected={(file) => void handleUpload(file)}
          >
            {busy ? "Uploading…" : "Upload"}
          </FilePickerButton>
        </header>

        {usage ? <LibraryUsage usage={usage} /> : null}

        {error ? <p className={styles.error}>{error}</p> : null}

        {!library && libraryError ? (
          <EmptyState
            variant="panel"
            role="alert"
            title="Couldn't load the library"
            action={
              <Button
                variant="secondary"
                onClick={() =>
                  refetchLibrary({ requestPolicy: "network-only" })
                }
              >
                Try again
              </Button>
            }
          >
            {formatGraphQLError(libraryError)}
          </EmptyState>
        ) : tracks.length === 0 ? (
          <EmptyState variant="panel" title="No tracks yet">
            Upload an MP3, M4A, OGG, WAV or WEBM file to build this
            campaign&apos;s library.
          </EmptyState>
        ) : (
          <ul className={styles.tracks}>
            {tracks.map((track) => (
              <LibraryTrackRow
                key={track.id}
                name={track.name}
                atCapacity={atCapacity}
                capacityHint={capacityHint}
                onAdd={() =>
                  run(() =>
                    addChannel({
                      input: {
                        campaignId,
                        source: "UPLOAD",
                        trackId: track.id,
                      },
                    }),
                  )
                }
                onRename={(name) =>
                  run(() => renameTrack({ id: track.id, name }))
                }
                onDelete={async () => {
                  await run(() => deleteTrack({ id: track.id }));
                  refreshLibrary();
                }}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
