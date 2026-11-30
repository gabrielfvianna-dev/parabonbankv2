// Tela de um cartão (o detalhe que abre ao tocar na lista de "Meus cartões").
//
// De cima para baixo, no jeito das outras telas do app:
//   1. O cartão desenhado.
//   2. Os dados em linhas: número, nome, validade, CVV, função, limite e aproximação.
//      Número inteiro, validade e CVV ficam escondidos; "Ver" pede a senha. Depois de ver,
//      "Copiar" abre o compartilhar do celular (lá tem a opção de copiar).
//   3. Os botões redondos: Bloquear, Configurar (limite, aproximação, cancelar) e Aproximar.
//
// Cartão corporativo visto pelo FUNCIONÁRIO: aparece o aviso "a empresa cadastrou este cartão para você"
// e o botão "Ativar cartão" (com a senha dele). Antes de ativar, ele não vê número, validade nem CVV.
// Ele pode bloquear, mas não desbloqueia o que a empresa bloqueou; limite e cancelar são da empresa.
//
// Segurança: os dados abertos ficam só na memória desta tela e somem quando a pessoa sai dela.
// Tudo que muda o cartão vai para o servidor, que confere de quem é o cartão e o limite do banco.

import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";

import Icon from "../components/Icon";
import Button from "../components/Button";
import Input from "../components/Input";
import TapToPay from "../components/TapToPay";
import {
  CARD_COLORS,
  CardFace,
  ControlsModal,
  PasswordModal,
  STATUS_LABEL,
  Sheet,
  formatCurrency,
  timeLeft,
} from "../components/cartoes";
import { PURCHASE_CATEGORIES, moneyToApi, onlyMoney } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

// O que o cartão faz, escrito para gente.
const FUNCTION_LABEL = {
  VIRTUAL: "Compras on-line (crédito)",
  VIRTUAL_24H: "Uma compra rápida (crédito)",
  CORPORATE: "Despesas da empresa",
};

export default function Cartao() {
  const router = useRouter();
  const { id } = useLocalSearchParams();

  const [data, setData] = useState(null); // lista inteira (o servidor não tem rota de um cartão só)
  const [loading, setLoading] = useState(true);
  const [revealed, setRevealed] = useState(null); // { number, expiry, cvv } depois da senha
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [configOpen, setConfigOpen] = useState(false);
  const [tapOpen, setTapOpen] = useState(false);
  const [passwordAsk, setPasswordAsk] = useState(null);
  const [buyOpen, setBuyOpen] = useState(false); // "Simular compra (teste)"

  const card = data?.cards?.find((c) => String(c.id) === String(id));

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setData(await apiRequest("/api/cartoes"));
    } catch (error) {
      Alert.alert("Cartão", error.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
      // Saiu da tela: número, validade e CVV somem.
      return () => setRevealed(null);
    }, [load])
  );

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  // Troca o cartão na lista pela versão que o servidor devolveu.
  function replaceCard(updated) {
    if (!updated) return load();
    setData((old) => ({ ...old, cards: old.cards.map((c) => (c.id === updated.id ? updated : c)) }));
  }

  async function control(path, body) {
    const result = await apiRequest(`/api/cartoes/${card.id}/${path}`, {
      method: "POST",
      body: JSON.stringify(body || {}),
    });
    replaceCard(result.card);
    return result;
  }

  // Botão redondo "Bloquear": um toque bloqueia ou desbloqueia na hora.
  async function toggleBlock() {
    try {
      setBusy(true);
      await control(card.status === "BLOCKED" ? "desbloquear" : "bloquear");
    } catch (error) {
      Alert.alert("Cartão", error.message);
    } finally {
      setBusy(false);
    }
  }

  function askReveal() {
    setPasswordAsk({
      title: "Ver dados do cartão",
      action: async (password) => {
        const result = await apiRequest(`/api/cartoes/${card.id}/dados`, {
          method: "POST",
          body: JSON.stringify({ password }),
        });
        setRevealed(result);
      },
    });
  }

  // Funcionário ativa o cartão corporativo que a empresa cadastrou para ele.
  function askActivate() {
    setPasswordAsk({
      title: "Ativar cartão",
      action: async (password) => {
        const result = await apiRequest(`/api/cartoes/${card.id}/ativar`, {
          method: "POST",
          body: JSON.stringify({ password }),
        });
        replaceCard(result.card);
        Alert.alert("Pronto!", result.message);
      },
    });
  }

  function askCancel() {
    setConfigOpen(false);
    Alert.alert("Cancelar cartão", `Cancelar o cartão final ${card.last4}? Não tem como desfazer.`, [
      { text: "Voltar", style: "cancel" },
      {
        text: "Cancelar cartão",
        style: "destructive",
        onPress: () =>
          setPasswordAsk({
            title: "Confirme para cancelar",
            action: async (password) => {
              await apiRequest(`/api/cartoes/${card.id}/cancelar`, {
                method: "POST",
                body: JSON.stringify({ password }),
              });
              router.back();
            },
          }),
      },
    ]);
  }

  // Header igual em todos os estados da tela.
  const header = (
    <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
      <Text style={styles.back}>← Voltar</Text>
    </Pressable>
  );

  if (!card) {
    return (
      <View style={styles.container}>
        <View style={styles.content}>
          {header}
          {loading ? (
            <ActivityIndicator size="large" color={theme.colors.burgundy} />
          ) : (
            <Text style={styles.empty}>Cartão não encontrado.</Text>
          )}
        </View>
      </View>
    );
  }

  const usable = card.status !== "EXPIRED";
  const blocked = card.status === "BLOCKED";
  const isHolder = card.role === "HOLDER";
  // Funcionário só vê os dados depois de ativar.
  const canReveal = usable && !(isHolder && !card.activatedAt);

  // Linhas de dados (rótulo à esquerda, valor à direita, ação opcional).
  const rows = [
    {
      label: "Número",
      value: revealed ? revealed.number : `•••• ${card.last4}`,
      action: canReveal && (revealed
        ? { text: "Copiar", onPress: () => Share.share({ message: revealed.number.replace(/\s/g, "") }) }
        : { text: "Ver", onPress: askReveal }),
    },
    { label: "Nome", value: card.printedName },
    { label: "Validade", value: revealed ? revealed.expiry : "••/••" },
    { label: "CVV", value: revealed ? revealed.cvv : "•••" },
    { label: "Função", value: FUNCTION_LABEL[card.type] },
    card.type === "CORPORATE" && { label: "Empresa", value: card.companyName },
    card.type === "CORPORATE" && { label: "Funcionário", value: card.holderName },
    { label: "Limite", value: formatCurrency(card.limit) },
    card.type === "VIRTUAL_24H" && { label: "Expira em", value: timeLeft(card.expiresAt, now) },
    { label: "Aproximação", value: card.contactless ? "Ligada" : "Desligada" },
    { label: "Situação", value: STATUS_LABEL[card.status] },
  ].filter(Boolean);

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {header}
        <Text style={styles.title}>{card.name}</Text>
        <Text style={styles.subtitle}>Final {card.last4}</Text>

        <CardFace card={card} companyName={data.companyName} revealed={revealed} now={now} />

        {/* Funcionário: a empresa cadastrou o cartão para ele, falta ativar */}
        {isHolder && card.status === "REGISTERED" && (
          <View style={styles.activate}>
            <Text style={styles.activateTitle}>{card.companyName} cadastrou este cartão para você</Text>
            <Text style={styles.activateText}>
              Ative para começar a usar. As compras saem da conta da empresa, dentro do limite que ela definiu.
            </Text>
            <Button title="Ativar cartão" onPress={askActivate} />
          </View>
        )}

        {/* Empresa: o cartão espera o funcionário ativar no app dele */}
        {!isHolder && card.type === "CORPORATE" && card.status === "REGISTERED" && (
          <Text style={styles.hint}>
            Este cartão já aparece no app de {card.holderName} (pelo CPF cadastrado). Ele ativa por lá.
          </Text>
        )}
        {card.blockedByCompany && isHolder && (
          <Text style={styles.hint}>A empresa bloqueou este cartão. Só ela pode desbloquear.</Text>
        )}

        {/* Dados do cartão */}
        <View style={styles.section}>
          {rows.map((row, i) => (
            <View key={row.label} style={[styles.infoRow, i > 0 && styles.infoRowBorder]}>
              <Text style={styles.infoLabel}>{row.label}</Text>
              <View style={styles.infoRight}>
                <Text style={styles.infoValue} numberOfLines={1}>{row.value}</Text>
                {row.action ? (
                  <Pressable accessibilityRole="button" onPress={row.action.onPress} hitSlop={8}>
                    <Text style={styles.infoAction}>{row.action.text}</Text>
                  </Pressable>
                ) : null}
              </View>
            </View>
          ))}
        </View>

        {Number(card.chosenLimit) > Number(card.limit) && (
          <Text style={styles.hint}>
            Você escolheu {formatCurrency(card.chosenLimit)}, mas hoje o banco libera {formatCurrency(card.limit)} neste cartão.
          </Text>
        )}

        {/* Botões redondos */}
        {usable && (
          <View style={styles.buttons}>
            <RoundButton
              icon={blocked ? "lock-open-outline" : "lock-closed-outline"}
              label={blocked ? "Desbloquear" : "Bloquear"}
              loading={busy}
              disabled={blocked && !card.canUnblock}
              onPress={toggleBlock}
            />
            <RoundButton icon="settings-outline" label="Configurar" onPress={() => setConfigOpen(true)} />
            <RoundButton
              icon="contactless"
              label="Aproximar"
              disabled={card.status !== "ACTIVE" || !card.contactless}
              onPress={() => setTapOpen(true)}
            />
          </View>
        )}

        {/* Só com as ferramentas de teste ligadas no servidor: não existe maquininha de verdade,
            então a compra é simulada para dar para ver a fatura funcionando. */}
        {data.devTools && card.status === "ACTIVE" && (
          <Pressable onPress={() => setBuyOpen(true)} style={styles.devLink}>
            <Icon name="cart-outline" size={16} />
            <Text style={styles.devText}>Simular compra (teste)</Text>
          </Pressable>
        )}
      </ScrollView>

      <BuyModal
        visible={buyOpen}
        card={card}
        onClose={() => setBuyOpen(false)}
        onDone={(message) => {
          setBuyOpen(false);
          Alert.alert("Compra", message);
        }}
      />

      <ControlsModal
        visible={configOpen}
        card={card}
        onClose={() => setConfigOpen(false)}
        control={control}
        onCancel={askCancel}
      />

      <TapToPay
        visible={tapOpen}
        onClose={() => setTapOpen(false)}
        color={CARD_COLORS[card.type]}
        badgeTop="PARABON"
        badgeBottom={`•••• ${card.last4}`}
        doneText={`Cartão final ${card.last4} liberado por aproximação.`}
      />

      <PasswordModal ask={passwordAsk} onClose={() => setPasswordAsk(null)} />
    </View>
  );
}

// Compra de teste: loja, valor, parcelas e categoria. Vai para a fatura do DONO do cartão.
function BuyModal({ visible, card, onClose, onDone }) {
  const [merchant, setMerchant] = useState("");
  const [amount, setAmount] = useState("");
  const [installments, setInstallments] = useState(1);
  const [category, setCategory] = useState("MERCADO");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);

  async function buy() {
    try {
      setSending(true);
      setErrors({});
      const r = await apiRequest("/api/dev/compra-cartao", {
        method: "POST",
        body: JSON.stringify({ cardId: card.id, merchant, amount: moneyToApi(amount), installments, category }),
      });
      setMerchant("");
      setAmount("");
      setInstallments(1);
      onDone(r.message);
    } catch (e) {
      setErrors(e.errors || { general: e.message });
    } finally {
      setSending(false);
    }
  }

  return (
    <Sheet visible={visible} onClose={onClose} title={`Simular compra · final ${card.last4}`}>
      <Input label="Loja" value={merchant} onChangeText={setMerchant} autoCapitalize="words" error={errors.merchant} maxLength={60} />
      <Input label="Valor" value={amount} onChangeText={(t) => setAmount(onlyMoney(t))} keyboardType="decimal-pad" error={errors.amount} />
      <Text style={styles.buyLabel}>Parcelas</Text>
      <View style={styles.buyChips}>
        {[1, 2, 3, 6, 10, 12].map((n) => (
          <Pressable key={n} onPress={() => setInstallments(n)} style={[styles.buyChip, installments === n && styles.buyChipOn]}>
            <Text style={[styles.buyChipText, installments === n && styles.buyChipTextOn]}>{n}x</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.buyLabel}>Categoria</Text>
      <View style={styles.buyChips}>
        {Object.entries(PURCHASE_CATEGORIES).map(([k, c]) => (
          <Pressable key={k} onPress={() => setCategory(k)} style={[styles.buyChip, category === k && styles.buyChipOn]}>
            <Icon name={c.icon} size={14} color={category === k ? theme.colors.white : theme.colors.burgundy} />
            <Text style={[styles.buyChipText, category === k && styles.buyChipTextOn]}>{c.name}</Text>
          </Pressable>
        ))}
      </View>
      {errors.general || errors.installments ? <Text style={styles.buyError}>{errors.general || errors.installments}</Text> : null}
      <Button title="Comprar" onPress={buy} loading={sending} />
    </Sheet>
  );
}

// Botão redondo com o nome embaixo (Bloquear, Configurar, Aproximar).
function RoundButton({ icon, label, onPress, disabled, loading }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [styles.round, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <View style={styles.roundCircle}>
        {loading ? (
          <ActivityIndicator color={theme.colors.burgundy} />
        ) : (
          <Icon name={icon} size={24} />
        )}
      </View>
      <Text style={styles.roundLabel}>{label}</Text>
    </Pressable>
  );
}

// Mesmos tamanhos e cores das telas Pix e Pagar.
const styles = StyleSheet.create({
  devLink: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, marginTop: theme.spacing.lg },
  devText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 13 },
  buyLabel: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: 6 },
  buyChips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: theme.spacing.md },
  buyChip: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radius.pill, borderWidth: 1, borderColor: theme.colors.roseDust },
  buyChipOn: { backgroundColor: theme.colors.burgundy, borderColor: theme.colors.burgundy },
  buyChipText: { color: theme.colors.burgundy, fontWeight: "700", fontSize: 12 },
  buyChipTextOn: { color: theme.colors.white },
  buyError: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.sm },

  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  empty: { color: theme.colors.espresso, fontSize: 15 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.35 },

  section: {
    backgroundColor: theme.colors.white,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.sm,
    borderRadius: theme.radius.large,
    marginTop: theme.spacing.lg,
  },
  infoRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 12, gap: 12 },
  infoRowBorder: { borderTopWidth: 1, borderTopColor: theme.colors.cream },
  infoLabel: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  infoRight: { flexDirection: "row", alignItems: "center", gap: 12, flexShrink: 1 },
  infoValue: { color: theme.colors.espresso, fontSize: 14, flexShrink: 1, textAlign: "right" },
  infoAction: { color: theme.colors.burgundy, fontSize: 14, fontWeight: "700" },
  activate: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large,
    padding: theme.spacing.md,
    marginTop: theme.spacing.lg,
    borderWidth: 2,
    borderColor: theme.colors.burgundy,
  },
  activateTitle: { color: theme.colors.burgundy, fontSize: 17, fontWeight: "700", marginBottom: 6 },
  activateText: { color: theme.colors.espresso, fontSize: 14, marginBottom: theme.spacing.md },
  hint: { color: theme.colors.wine, fontSize: 13, marginTop: theme.spacing.md, textAlign: "center" },

  buttons: { flexDirection: "row", justifyContent: "space-around", marginTop: theme.spacing.lg },
  round: { alignItems: "center", width: 96 },
  roundCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: theme.colors.white,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  roundSymbol: { color: theme.colors.burgundy, fontSize: 20, fontWeight: "700" },
  roundLabel: { color: theme.colors.espresso, fontSize: 12, fontWeight: "500" },
});
