"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { getPreferences, setPreference, usePreference } from "@/src/client/preferences";
import { PushToggle } from "@/src/components/shell/PushToggle";
import { measureUnits, remBaseRange, slackOptions, type PreferenceKey, type UserPreferences } from "@/src/lib/user-preferences";

type SaveState = "idle" | "saving" | "saved";

function Group({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="border-t border-border pt-4">
      <h3 className="pb-2 text-[11px] font-medium uppercase tracking-[0.05em] text-foreground-subtle" id={id}>{title}</h3>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function Row({ label, detail, labelId, children }: { label: string; detail?: string; labelId?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] text-foreground" id={labelId}>{label}</span>
        {detail ? <span className="block text-[12px] leading-[1.4] text-foreground-subtle">{detail}</span> : null}
      </span>
      {children}
    </div>
  );
}

function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  return (
    <div aria-label={label} className="dial-segmented h-8 shrink-0" role="group">
      {options.map((option) => (
        <button aria-pressed={value === option.value} className="h-7 px-2.5 text-[12px]" key={option.value} onClick={() => onChange(option.value)} type="button">
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      aria-checked={checked}
      aria-label={label}
      className={"relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary " + (checked ? "bg-primary" : "bg-white/[0.12]")}
      onClick={() => onChange(!checked)}
      role="switch"
      type="button"
    >
      <span className={"absolute top-0.5 size-4 rounded-full bg-white shadow transition-[left] " + (checked ? "left-[18px]" : "left-0.5")} />
    </button>
  );
}

/** Rem base: typed freely, saved once it's a whole number in range. */
function RemBaseInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  const [editing, setEditing] = useState(false);
  const shown = editing ? draft : String(value);
  const valid = (text: string) => {
    const number = Number(text);
    return Number.isInteger(number) && number >= remBaseRange.min && number <= remBaseRange.max ? number : null;
  };
  return (
    <Row detail={`1 rem = this many px (${remBaseRange.min}–${remBaseRange.max})`} label="Rem base" labelId={`${id}-label`}>
      <span className="flex shrink-0 items-center gap-1.5">
        <input
          aria-invalid={editing && valid(draft) === null}
          aria-labelledby={`${id}-label`}
          className="h-8 w-16 rounded-control bg-surface-inset px-2 text-right font-mono text-[12px] tabular-nums text-foreground outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary aria-[invalid=true]:outline aria-[invalid=true]:outline-1 aria-[invalid=true]:outline-danger"
          inputMode="numeric"
          max={remBaseRange.max}
          min={remBaseRange.min}
          onBlur={() => setEditing(false)}
          onChange={(event) => {
            setEditing(true);
            setDraft(event.target.value);
            const number = valid(event.target.value);
            if (number !== null) onChange(number);
          }}
          onFocus={() => {
            setDraft(String(value));
            setEditing(true);
          }}
          step={1}
          type="number"
          value={shown}
        />
        <span className="font-mono text-[12px] text-foreground-subtle">px</span>
      </span>
    </Row>
  );
}

/**
 * How Asbir behaves for this person, saved on their account as soon as something changes.
 * The same choices the canvas, inspector and home pages use (see src/client/preferences.ts).
 */
export function PreferencesForm() {
  const measureUnit = usePreference("measureUnit");
  const remBase = usePreference("remBase");
  const screensPanel = usePreference("canvas.screensPanel");
  const detailsPanel = usePreference("canvas.detailsPanel");
  const showChanges = usePreference("canvas.showChanges");
  const slack = usePreference("notifications.slack");
  const motion = usePreference("motion");
  const dateFormat = usePreference("dateFormat");
  const homeView = usePreference("homeView");
  const slackLabelId = useId();

  const [saveState, setSaveState] = useState<SaveState>("idle");
  const saves = useRef(0);
  const hideTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  function change<K extends PreferenceKey>(key: K, value: UserPreferences[K]) {
    if (getPreferences()[key] === value) return;
    const save = ++saves.current;
    setSaveState("saving");
    window.clearTimeout(hideTimer.current);
    void setPreference(key, value).then((saved) => {
      // Only the latest change decides what the status says.
      if (save !== saves.current) return;
      setSaveState(saved ? "saved" : "idle");
      if (saved) hideTimer.current = window.setTimeout(() => setSaveState("idle"), 2000);
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">Preferences</h2>
        <p aria-live="polite" className="flex items-center gap-1 text-[12px] text-foreground-subtle">
          {saveState === "saving" ? "Saving…" : null}
          {saveState === "saved" ? (
            <>
              <svg aria-hidden="true" className="size-3.5 text-success" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 16 16"><path d="m3.5 8.5 3 3 6-7" /></svg>
              Saved
            </>
          ) : null}
        </p>
      </div>
      <p className="-mt-2 text-[12px] leading-[1.45] text-foreground-subtle">Saved to your account, so they follow you to any browser or device.</p>

      <Group title="Inspector">
        <Row detail="How sizes and spacing show when you inspect a screen" label="Units">
          <Segmented label="Units" onChange={(value) => change("measureUnit", value)} options={measureUnits.map((unit) => ({ value: unit, label: unit }))} value={measureUnit} />
        </Row>
        {measureUnit === "rem" ? <RemBaseInput onChange={(value) => change("remBase", value)} value={remBase} /> : null}
      </Group>

      <Group title="Canvas">
        <Row detail="Hiding or showing a panel on a handoff changes these too" label="Open with screens panel">
          <Switch checked={screensPanel} label="Open with screens panel" onChange={(value) => change("canvas.screensPanel", value)} />
        </Row>
        <Row label="Open with details panel">
          <Switch checked={detailsPanel} label="Open with details panel" onChange={(value) => change("canvas.detailsPanel", value)} />
        </Row>
        <Row detail="Outline what changed since the previous version" label="Highlight changes">
          <Switch checked={showChanges} label="Highlight changes" onChange={(value) => change("canvas.showChanges", value)} />
        </Row>
      </Group>

      <Group title="Notifications">
        <Row detail="Slack messages, and pop-ups on devices where they're on" label="Notify me about" labelId={slackLabelId}>
          <div aria-labelledby={slackLabelId} className="dial-segmented h-8 shrink-0" role="radiogroup">
            {slackOptions.map((option) => (
              <button aria-checked={slack === option.value} className="h-7 px-2.5 text-[12px]" key={option.value} onClick={() => change("notifications.slack", option.value)} role="radio" title={option.detail} type="button">
                {option.label}
              </button>
            ))}
          </div>
        </Row>
        <div className="-mx-2.5 -mb-1">
          <PushToggle />
        </div>
      </Group>

      <Group title="Look & motion">
        <Row detail="Reduce turns animations down even if your system doesn't" label="Motion">
          <Segmented label="Motion" onChange={(value) => change("motion", value)} options={[{ value: "system", label: "Match system" }, { value: "reduce", label: "Reduce" }]} value={motion} />
        </Row>
        <Row detail={'"2h ago", or the date it happened'} label="Dates">
          <Segmented label="Dates" onChange={(value) => change("dateFormat", value)} options={[{ value: "relative", label: "Relative" }, { value: "absolute", label: "Exact" }]} value={dateFormat} />
        </Row>
        <Row detail="How projects show on your home page" label="Home view">
          <Segmented label="Home view" onChange={(value) => change("homeView", value)} options={[{ value: "folders", label: "Cards" }, { value: "list", label: "List" }]} value={homeView} />
        </Row>
      </Group>
    </div>
  );
}
