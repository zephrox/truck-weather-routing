import { timeOfDay, wallClock, weekday } from "../lib/format";
import { levelName } from "../lib/risk";
import { causeText, nearText } from "../lib/verdict";
import type { Checkpoint } from "../types";

const reading = (value: number | null, unit: string) =>
  value === null ? "Missing" : `${value} ${unit}`;

export function CheckpointDetails({
  checkpoint,
  loadLb,
}: {
  checkpoint: Checkpoint;
  loadLb: number;
}) {
  const eta = wallClock(checkpoint.eta);
  return (
    <article className="checkpoint">
      <header>
        <h3>{nearText(checkpoint)}</h3>
        <p>
          Arrives {weekday(eta)} {timeOfDay(eta)} {checkpoint.zone}, mile{" "}
          {Math.round(checkpoint.mile).toLocaleString("en-US")}
        </p>
      </header>
      <p className="checkpoint-level">
        <span className={`level-tag risk-${checkpoint.level}`}>{levelName(checkpoint.level)}</span>
        {causeText(checkpoint, loadLb)}
      </p>
      <dl>
        <div>
          <dt>Wind</dt>
          <dd>{reading(checkpoint.wind_mph, "mph")}</dd>
        </div>
        <div>
          <dt>Gusts</dt>
          <dd>{reading(checkpoint.gust_mph, "mph")}</dd>
        </div>
        <div>
          <dt>Rain</dt>
          <dd>{reading(checkpoint.rain_in_hr, "in/hr")}</dd>
        </div>
        <div>
          <dt>Snow</dt>
          <dd>{reading(checkpoint.snow_in_hr, "in/hr")}</dd>
        </div>
      </dl>
    </article>
  );
}
