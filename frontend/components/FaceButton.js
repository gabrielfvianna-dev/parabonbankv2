// Botão "Usar meu rosto": aparece embaixo dos campos de senha, para quem já cadastrou o rosto.
//
// Toque -> câmera (olhe reto + vire o rosto) -> o servidor confere -> devolve um passe "FACE.xxxx"
// que vale 2 minutos e UMA vez. O passe vai no lugar da senha (onToken), e a operação segue normal:
// o servidor aceita o passe em todo lugar que pede senha.
//
// Também exporta useFaceStatus (tem rosto cadastrado?) e verifyFace (para telas como o Face Pay).

import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import FaceCapture from "./FaceCapture";
import Icon from "./Icon";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

// O status fica guardado enquanto o app está aberto (não pergunta ao servidor em toda tela).
let statusGuardado = null;

export async function loadFaceStatus(force = false) {
  if (statusGuardado && !force) return statusGuardado;
  try {
    statusGuardado = await apiRequest("/api/biometria");
  } catch {
    statusGuardado = { enrolled: false, available: false };
  }
  return statusGuardado;
}

export function forgetFaceStatus() {
  statusGuardado = null;
}

export function useFaceStatus() {
  const [status, setStatus] = useState(statusGuardado);
  useEffect(() => {
    let vivo = true;
    loadFaceStatus().then((s) => vivo && setStatus(s));
    return () => {
      vivo = false;
    };
  }, []);
  return status;
}

// Envia as 2 fotos e devolve o passe (ou lança o erro com a mensagem para a pessoa).
export async function verifyFace(photos, action) {
  const r = await apiRequest("/api/biometria/verificar", { method: "POST", body: JSON.stringify({ photos, action }) });
  return r.faceToken;
}

export default function FaceButton({ action = "GERAL", onToken, label = "Usar meu rosto no lugar da senha" }) {
  const status = useFaceStatus();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ok, setOk] = useState(false);

  if (!status?.enrolled) return null;

  async function done(photos) {
    try {
      setBusy(true);
      setError("");
      const token = await verifyFace(photos, action);
      onToken(token);
      setOk(true);
      setOpen(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={() => {
          setError("");
          setOk(false);
          setOpen(true);
        }}
        style={({ pressed }) => [styles.button, ok && styles.buttonOk, pressed && styles.pressed]}
      >
        <Icon name={ok ? "checkmark-circle" : "scan-outline"} size={20} color={ok ? "#247A45" : theme.colors.burgundy} />
        <Text style={[styles.text, ok && styles.textOk]}>{ok ? "Rosto confirmado. Agora é só confirmar." : label}</Text>
      </Pressable>
      <FaceCapture
        visible={open}
        mode="verify"
        title="Confirmar com o rosto"
        busy={busy}
        error={error}
        onCancel={() => setOpen(false)}
        onDone={done}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 10,
    borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust, marginBottom: theme.spacing.md,
  },
  buttonOk: { borderColor: "#247A45", backgroundColor: "#E5F2EA" },
  pressed: { opacity: 0.7 },
  text: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 13 },
  textOk: { color: "#247A45" },
});
