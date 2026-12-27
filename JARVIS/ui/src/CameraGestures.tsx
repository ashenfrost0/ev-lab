import { useEffect, useState, type RefObject } from 'react';
import type { GestureRecognizer, NormalizedLandmark } from '@mediapipe/tasks-vision';

const assets = '/assets/gestures';
const instructions = 'Hold an open palm for a second to pin a frame. Hold a fist to clear it.';

// Some open hands score as “None” in the canned classifier, especially side-on.
// Check all four finger joint angles and fingertip extension in the camera plane.
function fingersExtended(hand: NormalizedLandmark[] | undefined) {
  if (!hand || hand.length !== 21) return false;
  const wrist = hand[0];
  return [5, 9, 13, 17].every(base => {
    const [knuckle, joint, , tip] = hand.slice(base, base + 4);
    const ax = joint.x - knuckle.x, ay = joint.y - knuckle.y;
    const bx = tip.x - joint.x, by = tip.y - joint.y;
    const alignment = (ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by));
    const reach = (p: NormalizedLandmark) => Math.hypot(p.x - wrist.x, p.y - wrist.y);
    return alignment > 0.85 && reach(tip) > 1.15 * reach(joint);
  });
}

export function CameraGestures({ video }: { video: RefObject<HTMLVideoElement | null> }) {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState('');
  const [frame, setFrame] = useState('');

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let detector: GestureRecognizer | undefined;
    let timer: number | undefined;
    let candidate = '';
    let firstSeen = 0;
    let fired = false;
    let lastVideoTime = -1;

    function sample() {
      const input = video.current;
      if (!input || !detector || input.readyState < 2 || input.currentTime === lastVideoTime) return;
      lastVideoTime = input.currentTime;
      const now = performance.now();
      const result = detector.recognizeForVideo(input, now);
      const best = result.gestures[0]?.[0];
      const recognized = best && best.score >= 0.75 ? best.categoryName : '';
      const pose = fingersExtended(result.landmarks[0]) ? 'Open_Palm' : recognized;
      if (pose !== candidate) {
        candidate = pose;
        firstSeen = now;
        fired = false;
      }
      if (fired || now - firstSeen < 850) return;
      if (pose === 'Open_Palm') {
        const canvas = document.createElement('canvas');
        canvas.width = Math.min(720, input.videoWidth);
        canvas.height = Math.round(input.videoHeight * canvas.width / input.videoWidth);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(input, 0, 0, canvas.width, canvas.height);
        setFrame(canvas.toDataURL('image/jpeg', 0.85));
        setStatus('Reference frame pinned on this PC.');
      } else if (pose === 'Closed_Fist') {
        setFrame('');
        setStatus('Reference frame cleared.');
      }
      fired = true;
    }

    function failed(error: unknown) {
      if (cancelled) return;
      setStatus('Gesture controls unavailable. ' + (error instanceof Error ? error.message : String(error)));
      setEnabled(false);
    }
    async function start() {
      setStatus('Loading local hand recognition…');
      const { FilesetResolver, GestureRecognizer } = await import('@mediapipe/tasks-vision');
      if (cancelled) return;
      const wasm = await FilesetResolver.forVisionTasks(assets);
      if (cancelled) return;
      const recognizer = await GestureRecognizer.createFromOptions(wasm, {
        baseOptions: { modelAssetPath: assets + '/gesture_recognizer.task' },
        runningMode: 'VIDEO', numHands: 1,
      });
      if (cancelled) { recognizer.close(); return; }
      detector = recognizer;
      setStatus('Gesture controls ready.');
      timer = window.setInterval(() => {
        try { sample(); } catch (error) { failed(error); }
      }, 160);
    }
    void start().catch(failed);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      detector?.close();
    };
  }, [enabled, video]);

  return <section>
    <button aria-pressed={enabled} onClick={() => { setStatus(''); setEnabled(!enabled); }}>
      {enabled ? 'Turn off gesture controls' : 'Enable gesture controls'}
    </button>
    {enabled && <p>{instructions}</p>}
    {status && <p role="status">{status}</p>}
    {frame && <figure style={{ margin: '12px 0' }}>
      <img src={frame} alt="Pinned camera reference" style={{ maxWidth: '100%' }} />
      <figcaption><button onClick={() => { setFrame(''); setStatus('Reference frame cleared.'); }}>Clear reference frame</button></figcaption>
    </figure>}
  </section>;
}
