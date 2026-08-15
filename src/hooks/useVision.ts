import { useEffect, useRef, useState } from "react";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

const BASE = import.meta.env.BASE_URL;

/**
 * Loads the hand landmarker. The wasm runtime and the .task model are both
 * served from public/, so nothing is fetched from a CDN.
 */
export function useHandLandmarker() {
  const [landmarker, setLandmarker] = useState<HandLandmarker | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let created: HandLandmarker | null = null;

    (async () => {
      try {
        const fileset = await FilesetResolver.forVisionTasks(`${BASE}wasm`);
        created = await HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: `${BASE}models/hand_landmarker.task`,
            delegate: "GPU",
          },
          runningMode: "VIDEO",
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        if (cancelled) {
          created.close();
          return;
        }
        setLandmarker(created);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();

    return () => {
      cancelled = true;
      created?.close();
    };
  }, []);

  return { landmarker, error };
}

/** Opens the webcam and pipes it into a hidden <video>. */
export function useCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // Front camera on a phone — you need to see your own hands.
          video: {
            facingMode: "user",
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setReady(true);
      } catch (e) {
        if (!cancelled) {
          setError(
            e instanceof Error
              ? `${e.name}: ${e.message}`
              : "Could not open the camera",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return { videoRef, ready, error };
}
