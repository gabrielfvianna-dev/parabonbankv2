// Câmera do reconhecimento facial (tela cheia), com os passos da prova de vida.
//
// Cadastro ("enroll"): 3 fotos: olhe reto, vire para um lado, vire para o outro.
// Confirmação ("verify"): 2 fotos: olhe reto, vire o rosto.
// Cada passo mostra a instrução, conta 3-2-1 e tira a foto sozinho (ou a pessoa toca em "Tirar agora").
// As fotos saem daqui direto para o servidor (que manda para o serviço Python e descarta):
// nada é salvo na galeria nem no celular.

import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from "react-native";

import Button from "./Button";
import Icon from "./Icon";
import theme from "../constants/theme";

const PASSOS = {
  enroll: [
    { texto: "Olhe reto para a câmera", icone: "person-outline" },
    { texto: "Vire o rosto devagar para um lado", icone: "arrow-back-outline" },
    { texto: "Agora vire para o outro lado", icone: "arrow-forward-outline" },
  ],
  verify: [
    { texto: "Olhe reto para a câmera", icone: "person-outline" },
    { texto: "Vire o rosto um pouco para o lado", icone: "swap-horizontal" },
  ],
};

// Escolhe o menor tamanho de foto com pelo menos 640 px (rápido de enviar e suficiente para o rosto).
function escolherTamanho(tamanhos) {
  const lista = (tamanhos || [])
    .map((t) => ({ t, lados: t.split("x").map(Number) }))
    .filter((x) => x.lados.length === 2 && x.lados.every(Number.isFinite))
    .map((x) => ({ ...x, maior: Math.max(...x.lados) }))
    .sort((a, b) => a.maior - b.maior);
  return (lista.find((x) => x.maior >= 640) || lista[lista.length - 1])?.t;
}

export default function FaceCapture({ visible, mode = "verify", title, onCancel, onDone, busy, error }) {
  const passos = PASSOS[mode];
  const [permission, requestPermission] = useCameraPermissions();
  const camera = useRef(null);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState(undefined);
  const [step, setStep] = useState(0);
  const [count, setCount] = useState(3);
  const [photos, setPhotos] = useState([]);
  const [taking, setTaking] = useState(false);

  // Abriu: começa do primeiro passo.
  useEffect(() => {
    if (visible) {
      setStep(0);
      setPhotos([]);
      setCount(3);
      setReady(false);
    }
  }, [visible]);

  // Contagem 3-2-1 de cada passo; no zero, tira a foto.
  useEffect(() => {
    if (!visible || !ready || busy || photos.length >= passos.length) return undefined;
    if (count === 0) {
      take();
      return undefined;
    }
    const timer = setTimeout(() => setCount((c) => c - 1), 900);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, ready, count, busy, photos.length]);

  async function onReady() {
    try {
      const tamanhos = await camera.current?.getAvailablePictureSizesAsync?.();
      setSize(escolherTamanho(tamanhos));
    } catch {
      // Sem a lista, a câmera usa o tamanho padrão.
    }
    setReady(true);
  }

  async function take() {
    if (taking || !camera.current) return;
    try {
      setTaking(true);
      const foto = await camera.current.takePictureAsync({ base64: true, quality: 0.5, exif: false, shutterSound: false });
      const novas = [...photos, foto.base64];
      setPhotos(novas);
      if (novas.length >= passos.length) {
        onDone(novas); // quem chamou envia ao servidor
      } else {
        setStep(novas.length);
        setCount(3);
      }
    } catch {
      setCount(3);
    } finally {
      setTaking(false);
    }
  }

  // Tentar de novo depois de um erro do servidor (foto escura, não virou...).
  function retry() {
    setStep(0);
    setPhotos([]);
    setCount(3);
  }

  const atual = passos[Math.min(step, passos.length - 1)];

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCancel}>
      <View style={styles.screen}>
        <View style={styles.top}>
          <Text style={styles.title}>{title || "Reconhecimento facial"}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Fechar" onPress={onCancel} hitSlop={10}>
            <Icon name="close" size={26} color={theme.colors.cream} />
          </Pressable>
        </View>

        {!permission ? (
          <ActivityIndicator color={theme.colors.cream} />
        ) : !permission.granted ? (
          // Sem permissão da câmera: explica e pede.
          <View style={styles.center}>
            <Icon name="camera-outline" size={48} color={theme.colors.cream} />
            <Text style={styles.text}>Precisamos da câmera da frente para reconhecer o seu rosto. As fotos não ficam no celular.</Text>
            <Button title="Permitir câmera" onPress={requestPermission} />
          </View>
        ) : (
          <>
            <View style={styles.cameraBox}>
              <CameraView
                ref={camera}
                style={StyleSheet.absoluteFill}
                facing="front"
                pictureSize={size}
                onCameraReady={onReady}
              />
              {/* Moldura oval: onde o rosto deve ficar */}
              <View style={styles.oval} pointerEvents="none" />
            </View>

            {/* Passos (bolinhas) e instrução */}
            <View style={styles.dots}>
              {passos.map((_, i) => (
                <View key={i} style={[styles.dot, i < photos.length && styles.dotDone, i === step && styles.dotNow]} />
              ))}
            </View>

            {busy ? (
              <View style={styles.center}>
                <ActivityIndicator color={theme.colors.cream} size="large" />
                <Text style={styles.text}>Conferindo o seu rosto...</Text>
              </View>
            ) : error ? (
              <View style={styles.center}>
                <Icon name="alert-circle-outline" size={32} color={theme.colors.roseDust} />
                <Text style={styles.text}>{error}</Text>
                <Button title="Tentar de novo" onPress={retry} />
              </View>
            ) : (
              <View style={styles.center}>
                <View style={styles.instruction}>
                  <Icon name={atual.icone} size={22} color={theme.colors.cream} />
                  <Text style={styles.instructionText}>{atual.texto}</Text>
                </View>
                <Text style={styles.count}>{ready ? count : ""}</Text>
                <Pressable onPress={take} disabled={!ready || taking} style={styles.takeNow}>
                  <Text style={styles.takeNowText}>Tirar agora</Text>
                </Pressable>
              </View>
            )}
            <Text style={styles.privacy}>As fotos vão cifradas para o banco e são apagadas depois da conferência.</Text>
          </>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.burgundy, padding: theme.spacing.lg, paddingTop: 50 },
  top: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: theme.spacing.md },
  title: { color: theme.colors.cream, fontSize: 20, fontWeight: "700" },
  cameraBox: { height: 380, borderRadius: 24, overflow: "hidden", backgroundColor: "#000", alignItems: "center", justifyContent: "center" },
  oval: { width: 220, height: 290, borderRadius: 150, borderWidth: 3, borderColor: theme.colors.cream, borderStyle: "dashed" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 8, marginTop: theme.spacing.md },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: "rgba(255,255,255,0.3)" },
  dotDone: { backgroundColor: theme.colors.roseDust },
  dotNow: { backgroundColor: theme.colors.cream, width: 24 },
  center: { alignItems: "center", gap: 12, marginTop: theme.spacing.lg },
  text: { color: theme.colors.cream, fontSize: 15, textAlign: "center" },
  instruction: { flexDirection: "row", alignItems: "center", gap: 8 },
  instructionText: { color: theme.colors.cream, fontSize: 18, fontWeight: "700" },
  count: { color: theme.colors.white, fontSize: 40, fontWeight: "700", height: 48 },
  takeNow: { paddingVertical: 8, paddingHorizontal: 16 },
  takeNowText: { color: theme.colors.roseDust, fontWeight: "700" },
  privacy: { color: theme.colors.roseDust, fontSize: 11, textAlign: "center", marginTop: "auto" },
});
