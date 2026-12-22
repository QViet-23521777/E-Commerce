"use client";

import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import { Volume2 } from "lucide-react";
import { useTranslations } from "next-intl";

/**
 * Connects to the shop's LiveKit room as a subscribe-only viewer and attaches
 * its video and audio. Audio starts muted (browser autoplay rules); the
 * unmute button unmutes it. Unmounting disconnects.
 */
export default function LivePlayer({ url, token }: { url: string; token: string }) {
  const t = useTranslations("live");
  const videoBox = useRef<HTMLDivElement>(null);
  const audioBox = useRef<HTMLDivElement>(null);
  const mutedRef = useRef(true);
  const [muted, setMuted] = useState(true);
  const [waiting, setWaiting] = useState(true);

  useEffect(() => {
    const room = new Room();
    const video = videoBox.current;
    const audio = audioBox.current;
    if (!video || !audio) return;

    room.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Video) {
        const el = track.attach();
        el.className = "w-full h-full object-contain";
        video.replaceChildren(el);
        setWaiting(false);
      } else if (track.kind === Track.Kind.Audio) {
        const el = track.attach();
        el.muted = mutedRef.current;
        audio.appendChild(el);
      }
    });
    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      track.detach().forEach((el) => el.remove());
      if (track.kind === Track.Kind.Video) setWaiting(true);
    });

    let cancelled = false;
    room.connect(url, token).catch(() => {
      if (!cancelled) setWaiting(true);
    });
    return () => {
      cancelled = true;
      void room.disconnect();
      video.replaceChildren();
      audio.replaceChildren();
    };
  }, [url, token]);

  const unmute = () => {
    mutedRef.current = false;
    setMuted(false);
    audioBox.current?.querySelectorAll("audio").forEach((a) => {
      a.muted = false;
      void a.play().catch(() => {});
    });
  };

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black">
      <div ref={videoBox} className="h-full w-full" />
      <div ref={audioBox} className="hidden" />
      {waiting && (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-white/70">
          {t("connecting")}
        </div>
      )}
      {muted && (
        <button
          type="button"
          onClick={unmute}
          className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-sm font-semibold text-white hover:bg-black"
        >
          <Volume2 className="h-4 w-4" /> {t("unmute")}
        </button>
      )}
    </div>
  );
}
