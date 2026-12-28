import { TextField } from "@/ui";
import { formatCodeInput } from "../logic";

/** An 8-character code field that upper-cases and groups as you type ("K7M2-9QXP"). */
export function CodeField({ label, value, onChange, onSubmit, testID, error }: { label: string; value: string; onChange: (value: string) => void; onSubmit: () => void; testID: string; error?: string | null }) {
  return (
    <TextField
      label={label}
      testID={testID}
      value={value}
      onChangeText={(text) => onChange(formatCodeInput(text))}
      onSubmitEditing={onSubmit}
      error={error}
      placeholder="XXXX-XXXX"
      autoCapitalize="characters"
      autoComplete="off"
      autoCorrect={false}
      spellCheck={false}
      autoFocus
      style={{ fontSize: 24, lineHeight: 30, letterSpacing: 3, textAlign: "center", minHeight: 64, fontWeight: "600" }}
    />
  );
}
