"use client";

import { useId } from "react";
import { OptionPicker, type PickerOption } from "@/features/leads/option-picker";

const HOURS_24: readonly PickerOption[] = Array.from({ length: 24 }, (_, hour) => { const text = String(hour).padStart(2, "0"); return { value: text, label: text }; });
const MINUTES: readonly PickerOption[] = Array.from({ length: 60 }, (_, minute) => { const text = String(minute).padStart(2, "0"); return { value: text, label: text }; });

/** A 24-hour clock (hour 00-23, minutes). The value stays "HH:mm", the same as the time input it replaces; "" shows no time picked. */
export function TimeField({ label, value, onChange }: { label: string; value: string; onChange: (time: string) => void }) {
  const hourLabelId = useId();
  const minuteLabelId = useId();
  const [rawHour, rawMinute] = value.split(":");
  const hour = value ? (rawHour ?? "00").padStart(2, "0") : "";
  const minute = value ? (rawMinute ?? "00").padStart(2, "0") : "";

  function change(next: { hour?: string; minute?: string }) {
    onChange(`${next.hour ?? (hour || "00")}:${next.minute ?? (minute || "00")}`);
  }

  return <div className="mvp-task-card__field" role="group" aria-label={label}><span>{label}</span>
    <div className="mvp-task-card__time">
      <div className="mvp-task-card__time-part"><span id={hourLabelId} hidden>Hour</span>
        <OptionPicker labelId={hourLabelId} value={hour} placeholder="Hour" options={HOURS_24} scrollable onChange={(next) => change({ hour: next })} />
      </div>
      <div className="mvp-task-card__time-part"><span id={minuteLabelId} hidden>Minutes</span>
        <OptionPicker labelId={minuteLabelId} value={minute} placeholder="Minutes" options={MINUTES} scrollable onChange={(next) => change({ minute: next })} />
      </div>
    </div>
  </div>;
}
