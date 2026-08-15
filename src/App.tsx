import { useCallback, useState } from "react";
import HandLens, { type Shot } from "./components/HandLens";
import "./App.css";

const KEYS: [string, string][] = [
  ["Space", "next lens"],
  ["M", "lens / draw mode"],
  ["C", "clear drawing"],
  ["P", "pen color"],
  ["G", "replay last capture as a puzzle"],
  ["R", "reshuffle puzzle"],
  ["3 4 5", "puzzle grid size"],
  ["D", "debug overlay"],
];

export default function App() {
  const [shots, setShots] = useState<Shot[]>([]);

  const onShot = useCallback((shot: Shot) => {
    setShots((prev) => [shot, ...prev].slice(0, 12));
  }, []);

  return (
    <main className="app">
      <header>
        <h1>HANDLENS</h1>
        <p>
          Frame a shot with two hands, hold still, then solve what you captured.
        </p>
      </header>

      <HandLens onShot={onShot} />

      <section className="guide">
        <div>
          <h2>Gestures</h2>
          <ul>
            <li>
              <b>Two "L" hands</b> — thumb and index out on both hands. Join
              them, then pull apart to open the frame.
            </li>
            <li>
              <b>Hold still 3s</b> — captures whatever is inside the frame.
            </li>
            <li>
              <b>Point</b> — in puzzle mode, hover a tile next to the gap to
              slide it. In lens mode, hold to enter draw mode.
            </li>
            <li>
              <b>Open palm</b> — hold to go back to lens mode.
            </li>
            <li>
              <b>Fist</b> — clears the drawing.
            </li>
          </ul>
        </div>
        <div>
          <h2>Keys</h2>
          <ul className="keys">
            {KEYS.map(([k, what]) => (
              <li key={k}>
                <kbd>{k}</kbd>
                <span>{what}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {shots.length > 0 && (
        <section className="shots">
          <h2>Captures</h2>
          <div className="strip">
            {shots.map((shot) => (
              <a key={shot.name} href={shot.url} download={shot.name}>
                <img src={shot.url} alt={shot.name} />
                <span>{shot.name}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
