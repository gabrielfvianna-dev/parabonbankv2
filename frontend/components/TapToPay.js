// Animação de "aproximar para pagar", usada no cartão e no Pix por aproximação.
//
// Ondas saem do cartãozinho por alguns segundos ("procurando a maquininha") e depois aparece o ✓.
// É SÓ a parte visual: nenhuma compra e nenhum Pix acontecem aqui. Quando existir leitura NFC de
// verdade, ela entra no lugar do relógio de 3,5 segundos (o resto da tela continua igual).
//
// Props:
//   visible / onClose        abre e fecha
//   color                    cor do cartãozinho do meio
//   badgeTop, badgeBottom    o que vai escrito no cartãozinho (ex.: "PARABON" e "•••• 1234")
//   waitingTitle, waitingText, doneTitle, doneText   textos de antes e depois do ✓

import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Modal, StyleSheet, Text, View } from "react-native";

import Button from "./Button";
import Icon from "./Icon";
import theme from "../constants/theme";

const TEMPO_PROCURANDO = 3500; // milissegundos até aparecer o ✓

export default function TapToPay({
  visible,
  onClose,
  color = theme.colors.burgundy,
  badgeTop = "PARABON",
  badgeBottom = "",
  waitingTitle = "Aproxime da maquininha",
  waitingText = "Segure o celular perto do leitor...",
  doneTitle = "Pronto para pagar",
  doneText = "",
}) {
  const wave1 = useRef(new Animated.Value(0)).current;
  const wave2 = useRef(new Animated.Value(0)).current;
  const wave3 = useRef(new Animated.Value(0)).current;
  const float = useRef(new Animated.Value(0)).current;
  const check = useRef(new Animated.Value(0)).current;
  const [done, setDone] = useState(false);
  const waves = [wave1, wave2, wave3];

  useEffect(() => {
    if (!visible) return undefined;
    const all = [wave1, wave2, wave3];
    setDone(false);
    check.setValue(0);

    // Cada onda cresce e some, uma atrás da outra, sem parar.
    const loops = all.map((wave, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.delay(i * 450),
          Animated.timing(wave, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: true }),
          Animated.timing(wave, { toValue: 0, duration: 0, useNativeDriver: true }),
        ])
      )
    );
    // O cartãozinho "flutua" de leve, como se estivesse sendo aproximado.
    const bob = Animated.loop(
      Animated.sequence([
        Animated.timing(float, { toValue: 1, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(float, { toValue: 0, duration: 900, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ])
    );
    loops.forEach((l) => l.start());
    bob.start();

    // Depois do tempo: pronto, aparece o ✓ com um pulinho.
    const timer = setTimeout(() => {
      loops.forEach((l) => l.stop());
      bob.stop();
      setDone(true);
      Animated.spring(check, { toValue: 1, friction: 4, useNativeDriver: true }).start();
    }, TEMPO_PROCURANDO);

    // Fechou no meio: para tudo e volta as ondas para o começo.
    return () => {
      clearTimeout(timer);
      loops.forEach((l) => l.stop());
      bob.stop();
      all.forEach((w) => w.setValue(0));
    };
  }, [visible, wave1, wave2, wave3, float, check]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.screen}>
        <View>
          <Text style={styles.title}>{done ? doneTitle : waitingTitle}</Text>
          <Text style={styles.text}>{done ? doneText : waitingText}</Text>
        </View>

        <View style={styles.stage}>
          {!done &&
            waves.map((wave, i) => (
              <Animated.View
                key={i}
                style={[
                  styles.wave,
                  {
                    opacity: wave.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
                    transform: [{ scale: wave.interpolate({ inputRange: [0, 1], outputRange: [0.6, 2.2] }) }],
                  },
                ]}
              />
            ))}

          <Animated.View
            style={[
              styles.miniCard,
              { backgroundColor: color },
              { transform: [{ translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -10] }) }] },
            ]}
          >
            <Text style={styles.miniTop}>{badgeTop}</Text>
            <Icon name="contactless" size={22} color={theme.colors.cream} />
            <Text style={styles.miniBottom}>{badgeBottom}</Text>
          </Animated.View>

          {done && (
            <Animated.View style={[styles.check, { transform: [{ scale: check }] }]}>
              <Icon name="checkmark" size={34} color={theme.colors.white} />
            </Animated.View>
          )}
        </View>

        <View style={{ width: "100%" }}>
          <Button title={done ? "Fechar" : "Cancelar"} variant="secondary" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1, backgroundColor: theme.colors.burgundy, alignItems: "center", justifyContent: "space-between",
    padding: theme.spacing.lg, paddingTop: 80, paddingBottom: 48,
  },
  title: { color: theme.colors.cream, fontSize: 24, fontWeight: theme.fontWeight.bold, textAlign: "center" },
  text: { color: theme.colors.roseDust, fontSize: 14, marginTop: 8, textAlign: "center" },
  stage: { width: 260, height: 260, alignItems: "center", justifyContent: "center" },
  wave: { position: "absolute", width: 180, height: 180, borderRadius: 90, borderWidth: 3, borderColor: theme.colors.cream },
  miniCard: {
    width: 170, height: 106, borderRadius: 14, padding: 12, justifyContent: "space-between",
    borderWidth: 1, borderColor: "rgba(255,255,255,0.3)",
  },
  miniTop: { color: theme.colors.cream, fontWeight: theme.fontWeight.bold, letterSpacing: 2, fontSize: 12 },
  miniWaves: { color: theme.colors.cream, fontWeight: theme.fontWeight.bold },
  miniBottom: { color: theme.colors.white, fontSize: 13, letterSpacing: 1 },
  check: {
    position: "absolute", bottom: 20, right: 30, width: 64, height: 64, borderRadius: 32, backgroundColor: "#2E9E5B",
    alignItems: "center", justifyContent: "center", borderWidth: 3, borderColor: theme.colors.cream,
  },
  checkText: { color: theme.colors.white, fontSize: 34, fontWeight: theme.fontWeight.bold },
});
