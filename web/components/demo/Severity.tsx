import { rankOf, type Level } from "@/lib/severity";
import styles from "./Severity.module.css";

/**
 * A damage level as a small mark: one, two or three bars, and the level's name. The bars carry the level without
 * colour (how many are filled); the colour only repeats it.
 */
export function Severity({ level, label }: { level: Level; label: string }) {
  return (
    <span className={styles.mark} data-level={level}>
      <span className={styles.bars} aria-hidden>
        {[1, 2, 3].map((bar) => (
          <i key={bar} data-on={bar <= rankOf(level)} />
        ))}
      </span>
      {label}
    </span>
  );
}
