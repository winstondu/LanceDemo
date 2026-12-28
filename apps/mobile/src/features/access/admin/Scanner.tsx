/** The camera view that looks for a request code. On the web this is getUserMedia plus a QR decoder. */
import { Camera, CameraView } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { colors, radius, spacing } from "@/theme";
import { AppText, Loading } from "@/ui";
import { codeFromQr } from "../logic";
import { prepareQrDecoder } from "./qr-decoder";

const QR_ONLY = { barcodeTypes: ["qr" as const] };

export function Scanner({ paused, onCode, onUnavailable }: { paused: boolean; onCode: (code: string) => void; onUnavailable: (reason: string) => void }) {
  const [ready, setReady] = useState(false);
  const [foreign, setForeign] = useState(false);
  const handlers = useRef({ onCode, onUnavailable, paused });
  handlers.current = { onCode, onUnavailable, paused };

  useEffect(() => {
    let left = false;
    prepareQrDecoder();
    Camera.requestCameraPermissionsAsync().then(
      (permission) => {
        if (left) return;
        if (permission.granted) setReady(true);
        else handlers.current.onUnavailable("There's no camera, or Lance isn't allowed to use it.");
      },
      () => {
        if (!left) handlers.current.onUnavailable("The camera can't be used here.");
      },
    );
    return () => {
      left = true;
    };
  }, []);

  return (
    <View testID="scanner" style={{ flex: 1, minHeight: 260, borderRadius: radius.xl, overflow: "hidden", backgroundColor: "#1C1C1C" }}>
      {ready ? (
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          barcodeScannerSettings={QR_ONLY}
          onMountError={() => handlers.current.onUnavailable("The camera couldn't be started.")}
          onBarcodeScanned={
            paused
              ? undefined
              : ({ data }) => {
                  if (handlers.current.paused) return;
                  const code = codeFromQr(data);
                  if (code) handlers.current.onCode(code);
                  setForeign(code === null);
                }
          }
        />
      ) : (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <Loading />
          <AppText variant="small" center color="#D0D0D0" style={{ paddingBottom: spacing.xxl }}>
            Allow the camera when your browser asks.
          </AppText>
        </View>
      )}
      {ready ? (
        <View pointerEvents="none" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" }}>
          <View style={{ width: 210, height: 210, borderRadius: radius.xl, borderWidth: 3, borderColor: foreign ? colors.dangerBg : "#FFFFFF" }} />
          <AppText variant="smallStrong" color="#FFFFFF" style={{ paddingTop: spacing.lg, textShadow: "0 1px 4px rgba(0,0,0,0.7)" } as object}>
            {foreign ? "That isn't a Lance request code." : "Point at the code on their phone"}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}
