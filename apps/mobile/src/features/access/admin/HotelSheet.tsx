import { Ionicons } from "@expo/vector-icons";
import type { AdminProperty } from "@lance/shared";
import { View } from "react-native";
import { describeError } from "@/api";
import { colors, spacing } from "@/theme";
import { AppText, InlineError, Sheet } from "@/ui";
import { OptionRow } from "../parts/OptionRow";
import { useChooseHotel } from "./use-admin";

/** Switch the hotel the panel works on. Does not bind the phone. */
export function HotelSheet({ visible, onClose, properties, selectedId }: { visible: boolean; onClose: () => void; properties: AdminProperty[]; selectedId: string | null }) {
  const choose = useChooseHotel(onClose);
  return (
    <Sheet visible={visible} onClose={onClose} title="Change hotel" testID="hotel-sheet">
      <View style={{ gap: spacing.md }}>
        <HotelRows properties={properties} selectedId={selectedId} onChoose={(propertyId) => (propertyId === selectedId ? onClose() : choose.mutate({ propertyId, bind: false }))} />
        <InlineError message={choose.isError ? describeError(choose.error) : null} />
        <AppText variant="small">Requests you approve and people you add go to the hotel chosen here.</AppText>
      </View>
    </Sheet>
  );
}

export function HotelRows({ properties, selectedId, onChoose }: { properties: AdminProperty[]; selectedId: string | null; onChoose: (propertyId: string) => void }) {
  return properties.map((property) => (
    <OptionRow
      key={property.id}
      icon="business-outline"
      testID={`choose-hotel-${property.id}`}
      title={property.name}
      body={`${property.roomCount} rooms${property.boundToThisPhone ? " · on this phone" : ""}`}
      right={property.id === selectedId ? <Ionicons name="checkmark-circle" size={26} color={colors.ink} /> : undefined}
      onPress={() => onChoose(property.id)}
    />
  ));
}
