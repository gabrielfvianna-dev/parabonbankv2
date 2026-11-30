// Tela de abertura. Quem já entrou neste celular com a senha e cadastrou o rosto vê
// "Entrar com o rosto": a câmera confere o rosto (com prova de vida) e o app abre direto.
// O celular (sessão guardada no cofre seguro do aparelho) + o rosto = dois fatores.

import * as SecureStore from "expo-secure-store";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import FaceCapture from "../components/FaceCapture";
import { loadFaceStatus, verifyFace } from "../components/FaceButton";
import theme from "../constants/theme";

export default function Index() {
  // Permite navegar entre as telas do aplicativo.
  const router = useRouter();
  const [faceLogin, setFaceLogin] = useState(false);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cameraError, setCameraError] = useState("");

  // Tem sessão guardada e rosto cadastrado? Então dá para entrar com o rosto.
  useEffect(() => {
    SecureStore.getItemAsync("parabon_token")
      .then(async (token) => {
        if (!token) return;
        const s = await loadFaceStatus(true);
        setFaceLogin(Boolean(s?.enrolled) && !s?.lockedUntil);
      })
      .catch(() => {});
  }, []);

  async function onPhotos(photos) {
    try {
      setBusy(true);
      setCameraError("");
      await verifyFace(photos, "LOGIN");
      setCamera(false);
      router.replace("/dashboard");
    } catch (e) {
      setCameraError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.container}>
      {/* Identidade visual do Parabon Bank */}
      <View style={styles.brandContainer}>
        <Text style={styles.brand}>PARABON</Text>

        <Text style={styles.bank}>BANK</Text>
      </View>

      {/* Mensagem principal da tela inicial */}
      <Text style={styles.title}>
        Simplicidade e confiança para cuidar do seu dinheiro.
      </Text>

      {/* Botões principais de acesso */}
      <View style={styles.buttonsContainer}>
        {faceLogin && (
          <Button title="Entrar com o rosto" onPress={() => { setCameraError(""); setCamera(true); }} />
        )}
        <Button title={faceLogin ? "Entrar com senha" : "Entrar"} variant={faceLogin ? "secondary" : "primary"} onPress={() => router.push("/login")} />

        <Button
          title="Criar conta"
          variant="secondary"
          onPress={() => router.push("/cadastro")}
        />
      </View>

      <FaceCapture
        visible={camera}
        mode="verify"
        title="Entrar com o rosto"
        busy={busy}
        error={cameraError}
        onCancel={() => setCamera(false)}
        onDone={onPhotos}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.colors.cream,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.xl,
    justifyContent: "space-between",
  },

  brandContainer: {
    alignItems: "center",
    marginTop: theme.spacing.xl,
  },

  brand: {
    color: theme.colors.burgundy,
    fontSize: 32,
    fontWeight: theme.fontWeight.bold,
    letterSpacing: 3,
  },

  bank: {
    color: theme.colors.wine,
    fontSize: theme.fontSize.medium,
    fontWeight: theme.fontWeight.medium,
    letterSpacing: 5,
  },

  title: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.large,
    fontWeight: theme.fontWeight.medium,
    textAlign: "center",
    lineHeight: 30,
    paddingHorizontal: theme.spacing.md,
  },

  buttonsContainer: {
    width: "100%",
    gap: theme.spacing.md,
    marginBottom: theme.spacing.md,
  },
});
