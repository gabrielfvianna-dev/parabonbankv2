// Peças da área de cartões, usadas pelas telas app/cartoes.js (lista) e app/cartao.js (detalhe).
//
//   CardFace       o cartão desenhado (número escondido até a pessoa pedir com a senha)
//   LimitPanel     quanto de limite o banco libera e a conta passo a passo (o número vem do servidor)
//   ControlsModal  "Configurar": limite, bloqueio, pagamento por aproximação e cancelar
//   PasswordModal  pede a senha antes de mostrar dados ou cancelar
//   Sheet          janela que sobe de baixo, o mesmo jeito para todas
//
// Nada aqui decide limite nem guarda número de cartão: tudo vem pronto e conferido pelo servidor.

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";

import Button from "./Button";
import Input from "./Input";
import Icon from "./Icon";
import FaceButton from "./FaceButton";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const { width: SCREEN_WIDTH } = Dimensions.get("window");
export const CARD_WIDTH = SCREEN_WIDTH - theme.spacing.lg * 2;
const CARD_HEIGHT = CARD_WIDTH * 0.62; // proporção de um cartão de verdade

export const formatCurrency = (value) =>
  Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Só números e uma vírgula, para o campo de limite.
export const onlyMoney = (text) => text.replace(/[^\d,]/g, "").replace(/(,.*?),/g, "$1");

// CPF com pontos e traço enquanto a pessoa digita.
export const formatCpf = (text) => {
  const d = text.replace(/\D/g, "").slice(0, 11);
  return d
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
};

// Quanto falta para o cartão 24 h acabar ("12h 40min").
export const timeLeft = (expiresAt, now) => {
  if (!expiresAt) return "";
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return "expirado";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}min` : `${m}min`;
};

export const STATUS_LABEL = {
  ACTIVE: "Ativo",
  BLOCKED: "Bloqueado",
  REGISTERED: "Aguardando ativação",
  EXPIRED: "Expirado",
};

// Cor de cada tipo de cartão (o corporativo é escuro, para diferenciar na hora).
export const CARD_COLORS = {
  VIRTUAL: theme.colors.burgundy,
  VIRTUAL_24H: theme.colors.wine,
  CORPORATE: theme.colors.espresso,
};

export const TYPE_INFO = {
  VIRTUAL: { symbol: "card-outline", pitch: "Para compras on-line. Vale por 5 anos." },
  VIRTUAL_24H: { symbol: "time-outline", pitch: "Para uma compra rápida. Some sozinho em 24 horas." },
  CORPORATE: { symbol: "briefcase-outline", pitch: "Para um funcionário. Fica na conta da empresa." },
};

// ------------------------------------------------------------ painel do limite

// Mostra o limite que o banco calculou e, num toque, a conta passo a passo.
export function LimitPanel({ info }) {
  const [open, setOpen] = useState(false);
  const height = useRef(new Animated.Value(0)).current;

  // Abre e fecha a explicação deslizando.
  useEffect(() => {
    Animated.timing(height, { toValue: open ? 1 : 0, duration: 250, useNativeDriver: false }).start();
  }, [open, height]);

  if (!info.available) {
    return (
      <View style={[styles.limitPanel, styles.limitPanelOff]}>
        <Text style={styles.limitPanelLabel}>Seu limite de cartão</Text>
        <Text style={styles.limitPanelValue}>Indisponível</Text>
        <Text style={styles.limitPanelReason}>{info.reason}</Text>
      </View>
    );
  }

  return (
    <Pressable onPress={() => setOpen(!open)} style={styles.limitPanel}>
      <View style={styles.limitPanelRow}>
        <View>
          <Text style={styles.limitPanelLabel}>Seu limite de cartão</Text>
          <Text style={styles.limitPanelValue}>{formatCurrency(info.total)}</Text>
        </View>
        <View style={styles.scorePill}>
          <Text style={styles.scorePillText}>Score {info.score}</Text>
          <Text style={styles.scorePillBand}>{info.scoreBandName}</Text>
        </View>
      </View>
      <View style={styles.limitPanelHintRow}>
        <Text style={styles.limitPanelHint}>{open ? "Esconder a conta" : "Como calculamos"}</Text>
        <Icon name={open ? "chevron-up" : "chevron-down"} size={14} />
      </View>

      <Animated.View
        style={{
          overflow: "hidden",
          maxHeight: height.interpolate({ inputRange: [0, 1], outputRange: [0, 400] }),
          opacity: height,
        }}
      >
        {info.steps.map((step) => (
          <View key={step.label} style={styles.stepRow}>
            <Text style={styles.stepLabel}>{step.label}</Text>
            <Text style={styles.stepValue}>{step.value}</Text>
          </View>
        ))}
        <Text style={styles.stepNote}>
          Todos os cartões dividem este limite. Ele muda sozinho conforme você recebe, paga em dia e o tempo de conta aumenta.
        </Text>
      </Animated.View>
    </Pressable>
  );
}

// ------------------------------------------------------------ cartão desenhado

export function CardFace({ card, companyName, revealed, now }) {
  const dimmed = card.status === "BLOCKED" || card.status === "EXPIRED";

  // Quando os dados aparecem, o cartão dá uma "piscada" (cresce e volta) para chamar atenção.
  const pop = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!revealed) return;
    Animated.sequence([
      Animated.timing(pop, { toValue: 1.04, duration: 140, useNativeDriver: true }),
      Animated.spring(pop, { toValue: 1, friction: 4, useNativeDriver: true }),
    ]).start();
  }, [revealed, pop]);

  return (
    <Animated.View
      style={[styles.card, { backgroundColor: CARD_COLORS[card.type], transform: [{ scale: pop }] }]}
    >
      {/* Círculos de enfeite no fundo */}
      <View style={[styles.circle, { top: -60, right: -40 }]} />
      <View style={[styles.circle, { bottom: -80, left: -50, opacity: 0.08 }]} />

      <View style={styles.cardTop}>
        <View>
          <Text style={styles.cardBrand}>PARABON</Text>
          <Text style={styles.cardBrandSub}>{card.type === "CORPORATE" ? "BUSINESS" : "BANK"}</Text>
        </View>
        <Text style={styles.cardType}>
          {card.type === "VIRTUAL_24H" ? `24 h · ${timeLeft(card.expiresAt, now)}` : card.name.replace("Cartão ", "")}
        </Text>
      </View>

      {/* Chip e símbolo de aproximação */}
      <View style={styles.chipRow}>
        <View style={styles.chip} />
        {card.contactless && <Icon name="contactless" size={22} color={theme.colors.cream} />}
      </View>

      <Text style={styles.cardNumber}>{revealed ? revealed.number : `••••  ••••  ••••  ${card.last4}`}</Text>

      <View style={styles.cardBottom}>
        <View style={{ flex: 1 }}>
          <Text style={styles.cardSmall} numberOfLines={1}>{card.type === "CORPORATE" ? card.companyName || companyName : "Nome"}</Text>
          <Text style={styles.cardName} numberOfLines={1}>{card.printedName}</Text>
        </View>
        <View style={{ marginRight: 14 }}>
          <Text style={styles.cardSmall}>Validade</Text>
          <Text style={styles.cardName}>{revealed ? revealed.expiry : "••/••"}</Text>
        </View>
        <View>
          <Text style={styles.cardSmall}>CVV</Text>
          <Text style={styles.cardName}>{revealed ? revealed.cvv : "•••"}</Text>
        </View>
      </View>

      {/* Bloqueado ou expirado: véu escuro com o aviso por cima */}
      {dimmed && (
        <View style={styles.veil}>
          {card.status === "BLOCKED" && <Icon name="lock-closed" size={26} color={theme.colors.white} />}
          <Text style={styles.veilText}>{card.status === "BLOCKED" ? "BLOQUEADO" : "EXPIRADO"}</Text>
        </View>
      )}
    </Animated.View>
  );
}

function ActionButton({ symbol, label, onPress, disabled }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <View style={styles.actionIcon}>
        <Text style={styles.actionSymbol}>{symbol}</Text>
      </View>
      <Text style={styles.actionLabel}>{label}</Text>
    </Pressable>
  );
}

// Janela que sobe de baixo (o mesmo jeito para todas as janelas desta tela).
export function Sheet({ visible, onClose, title, children }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.sheetHandle} />
        <View style={styles.sheetHeader}>
          <Text style={styles.sheetTitle}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Fechar" onPress={onClose}>
            <Icon name="close" size={24} />
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </View>
    </Modal>
  );
}

// ------------------------------------------------------------ controlar cartão

// O funcionário (titular do corporativo) só vê bloqueio e aproximação: limite e cancelar são da empresa.
export function ControlsModal({ visible, card, onClose, control, onCancel }) {
  const canManage = card.role !== "HOLDER";
  const [limit, setLimit] = useState("");
  const [busy, setBusy] = useState(null); // qual controle está esperando o servidor
  const [error, setError] = useState("");

  // Barra do limite (quanto do máximo está em uso): anda suave quando o limite muda.
  const bar = useRef(new Animated.Value(0)).current;
  const ratio = card.maxLimit ? Math.min(Number(card.limit) / card.maxLimit, 1) : 0;
  useEffect(() => {
    Animated.timing(bar, { toValue: ratio, duration: 450, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
  }, [ratio, bar]);

  // Cadeado: gira e pula quando bloqueia ou desbloqueia.
  const lock = useRef(new Animated.Value(card.status === "BLOCKED" ? 1 : 0)).current;
  useEffect(() => {
    Animated.spring(lock, { toValue: card.status === "BLOCKED" ? 1 : 0, friction: 5, useNativeDriver: true }).start();
  }, [card.status, lock]);

  useEffect(() => {
    if (visible) {
      setLimit(String(card.limit).replace(".", ","));
      setError("");
    }
  }, [visible, card.limit]);

  async function run(name, path, body) {
    try {
      setBusy(name);
      setError("");
      await control(path, body);
    } catch (e) {
      setError(e.errors?.limit || e.message);
    } finally {
      setBusy(null);
    }
  }

  const blocked = card.status === "BLOCKED";
  // Valores prontos: 25%, 50% e 100% do máximo do cartão.
  const quick = [0.25, 0.5, 1].map((p) => Math.round(card.maxLimit * p));

  return (
    <Sheet visible={visible} onClose={onClose} title={`Controlar · final ${card.last4}`}>
      {/* Limite (só a conta dona) */}
      {canManage && (
      <View style={styles.block}>
        <Text style={styles.blockTitle}>Limite do cartão</Text>
        <Text style={styles.limitValue}>{formatCurrency(card.limit)}</Text>
        <View style={styles.barTrack}>
          <Animated.View
            style={[styles.barFill, { width: bar.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }) }]}
          />
        </View>
        <Text style={styles.barCaption}>Máximo deste cartão: {formatCurrency(card.maxLimit)}</Text>

        {/* Um toque num valor pronto já salva */}
        <View style={styles.quickRow}>
          {quick.map((value) => (
            <Pressable
              key={value}
              onPress={() => run("limit", "limite", { limit: value })}
              style={({ pressed }) => [
                styles.quick,
                Number(card.limit) === value && styles.quickActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.quickText, Number(card.limit) === value && styles.quickTextActive]}>
                {formatCurrency(value).replace(",00", "")}
              </Text>
            </Pressable>
          ))}
        </View>

        <Input label="Outro valor" value={limit} onChangeText={(t) => setLimit(onlyMoney(t))} keyboardType="decimal-pad" />
        <Button
          title="Salvar limite"
          variant="secondary"
          loading={busy === "limit"}
          onPress={() => run("limit", "limite", { limit: limit.replace(",", ".") })}
        />
      </View>
      )}

      {/* Bloquear */}
      <View style={styles.switchRow}>
        <Animated.View
          style={[
            styles.lockBox,
            {
              transform: [
                { rotate: lock.interpolate({ inputRange: [0, 1], outputRange: ["-20deg", "0deg"] }) },
                { scale: lock.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 1.3, 1] }) },
              ],
            },
          ]}
        >
          <Icon name={blocked ? "lock-closed" : "lock-open"} size={22} />
        </Animated.View>
        <View style={{ flex: 1 }}>
          <Text style={styles.switchTitle}>Bloquear cartão</Text>
          <Text style={styles.switchText}>
            {card.blockedByCompany && card.role === "HOLDER"
              ? "A empresa bloqueou este cartão. Só ela pode desbloquear."
              : blocked
                ? "Nenhuma compra passa. Desbloqueie quando quiser."
                : "Bloqueia na hora, e dá para desfazer."}
          </Text>
        </View>
        {busy === "block" ? (
          <ActivityIndicator color={theme.colors.burgundy} />
        ) : (
          <Switch
            value={blocked}
            disabled={blocked && !card.canUnblock}
            onValueChange={(on) => run("block", on ? "bloquear" : "desbloquear")}
            trackColor={{ true: theme.colors.burgundy, false: theme.colors.roseDust }}
            thumbColor={theme.colors.white}
          />
        )}
      </View>

      {/* Pagar por aproximação */}
      <View style={styles.switchRow}>
        <View style={styles.lockBox}>
          <Icon name="contactless" size={24} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.switchTitle}>Pagar por aproximação</Text>
          <Text style={styles.switchText}>Encostar o celular na maquininha.</Text>
        </View>
        {busy === "tap" ? (
          <ActivityIndicator color={theme.colors.burgundy} />
        ) : (
          <Switch
            value={card.contactless}
            onValueChange={(on) => run("tap", "aproximacao", { enabled: on })}
            trackColor={{ true: theme.colors.burgundy, false: theme.colors.roseDust }}
            thumbColor={theme.colors.white}
          />
        )}
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {canManage && (
        <Pressable onPress={onCancel} style={styles.cancelLink}>
          <Text style={styles.cancelText}>Cancelar este cartão</Text>
        </Pressable>
      )}
    </Sheet>
  );
}

// ------------------------------------------------------------ senha

export function PasswordModal({ ask, onClose }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);

  // Cada pedido de senha começa com o campo vazio.
  useEffect(() => {
    setPassword("");
    setError("");
  }, [ask]);

  async function confirm() {
    if (!password) return setError("Digite sua senha.");
    try {
      setSending(true);
      await ask.action(password);
      onClose();
    } catch (e) {
      setError(e.errors?.password || e.message);
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={Boolean(ask)} onClose={onClose} title={ask?.title || ""}>
      <Input label="Sua senha" value={password} onChangeText={setPassword} secureTextEntry error={error} />
      <FaceButton action="CONFIRMAR" onToken={setPassword} />
      <Button title="Confirmar" onPress={confirm} loading={sending} />
    </Sheet>
  );
}

// ------------------------------------------------------------ estilos

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 56, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: theme.fontWeight.bold, marginBottom: theme.spacing.md },
  titleRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.espresso, fontSize: 24, fontWeight: theme.fontWeight.bold },
  newButton: { backgroundColor: theme.colors.burgundy, paddingVertical: 8, paddingHorizontal: 16, borderRadius: theme.radius.pill },
  newButtonText: { color: theme.colors.white, fontWeight: theme.fontWeight.bold },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.35 },

  emptyCard: {
    height: CARD_HEIGHT, borderRadius: 20, borderWidth: 2, borderStyle: "dashed", borderColor: theme.colors.roseDust,
    alignItems: "center", justifyContent: "center",
  },
  emptyPlus: { fontSize: 40, color: theme.colors.burgundy },
  emptyText: { color: theme.colors.burgundy, fontWeight: theme.fontWeight.bold, marginTop: 4 },

  // Cartão desenhado
  card: { width: CARD_WIDTH, height: CARD_HEIGHT, borderRadius: 20, padding: 20, overflow: "hidden", justifyContent: "space-between" },
  circle: { position: "absolute", width: 200, height: 200, borderRadius: 100, backgroundColor: theme.colors.white, opacity: 0.06 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  cardBrand: { color: theme.colors.cream, fontSize: 18, fontWeight: theme.fontWeight.bold, letterSpacing: 3 },
  cardBrandSub: { color: theme.colors.roseDust, fontSize: 9, letterSpacing: 4 },
  cardType: { color: theme.colors.cream, fontSize: 12, fontWeight: theme.fontWeight.medium },
  chipRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  chip: { width: 40, height: 30, borderRadius: 6, backgroundColor: "#D9B26F" },
  waves: { color: theme.colors.cream, fontSize: 16, fontWeight: theme.fontWeight.bold },
  cardNumber: { color: theme.colors.white, fontSize: 19, letterSpacing: 2, fontWeight: theme.fontWeight.medium },
  cardBottom: { flexDirection: "row", alignItems: "flex-end" },
  cardSmall: { color: theme.colors.roseDust, fontSize: 9, textTransform: "uppercase" },
  cardName: { color: theme.colors.white, fontSize: 13, fontWeight: theme.fontWeight.bold, marginTop: 2 },
  veil: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.55)", alignItems: "center", justifyContent: "center", gap: 6 },
  veilText: { color: theme.colors.white, fontSize: 18, fontWeight: theme.fontWeight.bold, letterSpacing: 2 },

  limitPanel: { backgroundColor: theme.colors.white, borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.lg },
  limitPanelOff: { borderWidth: 1, borderColor: theme.colors.roseDust },
  limitPanelRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  limitPanelLabel: { color: theme.colors.espresso, fontSize: 13 },
  limitPanelValue: { color: theme.colors.burgundy, fontSize: 24, fontWeight: theme.fontWeight.bold, marginTop: 2 },
  limitPanelReason: { color: theme.colors.wine, fontSize: 13, marginTop: 6 },
  limitPanelHint: { color: theme.colors.burgundy, fontSize: 12, fontWeight: theme.fontWeight.bold },
  scorePill: { backgroundColor: theme.colors.cream, borderRadius: theme.radius.medium, paddingVertical: 6, paddingHorizontal: 10, alignItems: "center" },
  scorePillText: { color: theme.colors.burgundy, fontSize: 13, fontWeight: theme.fontWeight.bold },
  scorePillBand: { color: theme.colors.espresso, fontSize: 11 },
  stepRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.colors.cream, gap: 8 },
  stepLabel: { color: theme.colors.espresso, fontSize: 13, flex: 1 },
  stepValue: { color: theme.colors.burgundy, fontSize: 13, fontWeight: theme.fontWeight.bold },
  stepNote: { color: theme.colors.espresso, fontSize: 11, marginTop: 8 },

  dots: { flexDirection: "row", justifyContent: "center", gap: 6, marginTop: theme.spacing.md },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: theme.colors.roseDust },
  dotActive: { width: 20, backgroundColor: theme.colors.burgundy },

  summary: {
    flexDirection: "row", justifyContent: "space-between", alignItems: "center", backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginTop: theme.spacing.lg,
  },
  summaryLabel: { color: theme.colors.espresso, fontSize: 13 },
  summaryValue: { color: theme.colors.burgundy, fontSize: 17, fontWeight: theme.fontWeight.bold, marginTop: 2 },
  badge: { backgroundColor: theme.colors.cream, paddingVertical: 4, paddingHorizontal: 10, borderRadius: theme.radius.pill },
  badgeOff: { backgroundColor: theme.colors.espresso },
  badgeText: { color: theme.colors.burgundy, fontSize: 12, fontWeight: theme.fontWeight.bold },
  badgeTextOff: { color: theme.colors.white },

  actions: { flexDirection: "row", gap: theme.spacing.sm, marginTop: theme.spacing.md },
  action: { flex: 1, alignItems: "center", backgroundColor: theme.colors.white, borderRadius: theme.radius.large, paddingVertical: theme.spacing.md },
  actionIcon: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center", marginBottom: 6,
  },
  actionSymbol: { color: theme.colors.burgundy, fontSize: 18, fontWeight: theme.fontWeight.bold },
  actionLabel: { color: theme.colors.espresso, fontSize: 12, fontWeight: theme.fontWeight.medium },
  hint: { color: theme.colors.wine, fontSize: 13, marginTop: theme.spacing.md, textAlign: "center" },

  // Janelas
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.4)" },
  sheet: {
    backgroundColor: theme.colors.cream, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: theme.spacing.lg,
    paddingTop: theme.spacing.sm, maxHeight: "88%",
  },
  sheetHandle: { alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: theme.colors.roseDust, marginBottom: theme.spacing.md },
  sheetHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: theme.spacing.md },
  sheetTitle: { color: theme.colors.espresso, fontSize: 20, fontWeight: theme.fontWeight.bold, flex: 1 },
  close: { color: theme.colors.burgundy, fontSize: 20, padding: 4 },

  typeOption: {
    flexDirection: "row", alignItems: "center", backgroundColor: theme.colors.white, borderRadius: theme.radius.large,
    padding: theme.spacing.md, marginBottom: theme.spacing.sm,
  },
  typeIcon: { width: 46, height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center", marginRight: theme.spacing.md },
  typeSymbol: { color: theme.colors.cream, fontSize: 20, fontWeight: theme.fontWeight.bold },
  typeName: { color: theme.colors.espresso, fontSize: 16, fontWeight: theme.fontWeight.bold },
  typePitch: { color: theme.colors.espresso, fontSize: 13, marginTop: 2, marginBottom: 4 },
  typeMax: { color: theme.colors.burgundy, fontSize: 12, fontWeight: theme.fontWeight.bold },
  arrow: { color: theme.colors.burgundy, fontSize: 24 },

  block: { backgroundColor: theme.colors.white, borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.md },
  blockTitle: { color: theme.colors.espresso, fontSize: 13 },
  limitValue: { color: theme.colors.burgundy, fontSize: 26, fontWeight: theme.fontWeight.bold, marginVertical: 4 },
  barTrack: { height: 8, borderRadius: 4, backgroundColor: theme.colors.cream, overflow: "hidden" },
  barFill: { height: 8, borderRadius: 4, backgroundColor: theme.colors.burgundy },
  barCaption: { color: theme.colors.espresso, fontSize: 12, marginTop: 6 },
  quickRow: { flexDirection: "row", gap: theme.spacing.sm, marginVertical: theme.spacing.md },
  quick: { flex: 1, alignItems: "center", paddingVertical: 8, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  quickActive: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  quickText: { color: theme.colors.burgundy, fontSize: 13, fontWeight: theme.fontWeight.bold },
  quickTextActive: { color: theme.colors.white },

  switchRow: {
    flexDirection: "row", alignItems: "center", backgroundColor: theme.colors.white, borderRadius: theme.radius.large,
    padding: theme.spacing.md, marginBottom: theme.spacing.md, gap: theme.spacing.md,
  },
  lockBox: { width: 34, alignItems: "center" },
  limitPanelHintRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 8 },
  lock: { fontSize: 22, width: 34, textAlign: "center", color: theme.colors.burgundy, fontWeight: theme.fontWeight.bold },
  switchTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: theme.fontWeight.bold },
  switchText: { color: theme.colors.espresso, fontSize: 12, marginTop: 2 },
  error: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.sm, textAlign: "center" },
  cancelLink: { alignItems: "center", paddingVertical: theme.spacing.md },
  cancelText: { color: theme.colors.wine, fontWeight: theme.fontWeight.bold },

});

export { styles as cardStyles };
