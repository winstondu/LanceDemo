/** Name and role: used by both sign-up paths and by "New staff member" in the admin panel. */
import { Ionicons } from "@expo/vector-icons";
import { STAFF_ROLE_LABELS, StaffRoleSchema, type StaffRole } from "@lance/shared";
import { Pressable, View } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText, TextField } from "@/ui";
import { ROLE_HINTS } from "../logic";

export interface PersonDraft {
  name: string;
  role: StaffRole | null;
}
export interface PersonDetails {
  name: string;
  role: StaffRole;
}

/** The trimmed details when the form is complete, else null. */
export function completePerson(draft: PersonDraft): PersonDetails | null {
  const name = draft.name.trim().replace(/\s+/g, " ");
  return name && draft.role ? { name, role: draft.role } : null;
}

export function PersonForm({ draft, onChange, onSubmit, nameLabel }: { draft: PersonDraft; onChange: (draft: PersonDraft) => void; onSubmit?: () => void; nameLabel: string }) {
  return (
    <View style={{ gap: spacing.xl }}>
      <TextField
        label={nameLabel}
        testID="person-name"
        value={draft.name}
        onChangeText={(name) => onChange({ ...draft, name })}
        onSubmitEditing={onSubmit}
        placeholder="First and last name"
        autoCapitalize="words"
        autoComplete="off"
        autoCorrect={false}
        maxLength={60}
      />
      <View style={{ gap: spacing.sm }} accessibilityRole="radiogroup" accessibilityLabel="Role">
        <AppText variant="label">Role</AppText>
        {StaffRoleSchema.options.map((role) => {
          const selected = draft.role === role;
          return (
            <Pressable
              key={role}
              testID={`role-${role}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              aria-checked={selected}
              onPress={() => onChange({ ...draft, role })}
              style={{
                flexDirection: "row",
                alignItems: "center",
                padding: spacing.lg,
                borderRadius: radius.lg,
                borderWidth: 1,
                borderColor: selected ? colors.ink : colors.line,
              }}
            >
              <View style={{ flex: 1 }}>
                <AppText variant="subheading">{STAFF_ROLE_LABELS[role]}</AppText>
                <AppText variant="small">{ROLE_HINTS[role]}</AppText>
              </View>
              <Ionicons name={selected ? "checkmark-circle" : "ellipse-outline"} size={24} color={selected ? colors.ink : colors.line} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
