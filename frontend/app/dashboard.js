import { useCallback, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import {
  ScrollView,
  StyleSheet,
  Text,
  View,
  Pressable,
  ActivityIndicator,
} from "react-native";

import Icon from "../components/Icon";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

export default function Dashboard() {
  const router = useRouter();
  const [showBalance, setShowBalance] = useState(true);

  const [cliente, setCliente] = useState(null);
  const [conta, setConta] = useState(null);
  // Fatura do cartão e lembretes dos próximos dias (cada um pode faltar sem derrubar a tela).
  const [invoice, setInvoice] = useState(null);
  const [reminders, setReminders] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Formata valores numéricos para o padrão monetário brasileiro.
  const formatCurrency = (value) => {
    return Number(value || 0).toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
  };

    // Busca o cliente e a conta; fatura e lembretes vêm em paralelo e, se falharem,
    // só aquele bloco mostra o aviso (o resto da tela continua funcionando).
const loadDashboard = useCallback(async () => {
  try {
    setLoading(true);
    setError("");

    const [dadosCliente, dadosFatura, dadosLembretes] = await Promise.all([
      apiRequest("/api/clientes/me"),
      apiRequest("/api/faturas").catch(() => null),
      apiRequest("/api/lembretes?days=7").catch(() => null),
    ]);

    // Preferência de Configurações > Privacidade: abrir com o saldo escondido.
    const esconder = await SecureStore.getItemAsync("parabon_esconder_saldo").catch(() => null);
    if (esconder === "1") setShowBalance(false);

    setCliente(dadosCliente.cliente);
    setConta(dadosCliente.contas?.[0] || null);
    setInvoice(dadosFatura);
    setReminders(dadosLembretes);
  } catch (err) {
    setError(err.message || "Não foi possível carregar os dados.");
  } finally {
    setLoading(false);
  }
}, []);

// Atualiza os dados sempre que o Dashboard recebe foco.
useFocusEffect(
  useCallback(() => {
    loadDashboard();
  }, [loadDashboard])
);


  const balance = formatCurrency(conta?.balance);

  // Atalhos da tela inicial: cada um abre a sua tela.
  // Pagar = pagar boleto. Cobrar = emitir boleto para outra pessoa.
  const shortcuts = [
    { id: "1", symbol: "swap-horizontal", title: "Pix", route: "/pix" },
    { id: "2", symbol: "barcode-outline", title: "Pagar", route: "/pagar" },
    { id: "3", symbol: "receipt-outline", title: "Cobrar", route: "/cobrar" },
    { id: "4", symbol: "cash-outline", title: "Pegar emprestado", route: "/emprestimo" },
  ];

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      {/* Cabeçalho */}
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>PARABON BANK</Text>

          <Text style={styles.greeting}>
            Olá, {cliente?.fullName?.split(" ")[0] || "cliente"}!
          </Text>

          <Text style={styles.subtitle}>
            Seja bem-vindo à sua conta.
          </Text>
        </View>

        {/* A letrinha abre Perfil e configurações (dados, senha, duas etapas, aparelhos, versão...) */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Abrir perfil e configurações"
          onPress={() => router.push("/perfil")}
          style={({ pressed }) => [styles.avatar, pressed && styles.pressed]}
        >
          <Text style={styles.avatarText}>
            {cliente?.fullName?.charAt(0)?.toUpperCase() || "U"}
          </Text>
          <View style={styles.avatarGear}>
            <Icon name="settings-sharp" size={11} color={theme.colors.white} />
          </View>
        </Pressable>
      </View>

      {/* Cartão de saldo: tocar abre a Conta (Para usar / Usado, movimentações e Retirar extrato) */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Abrir conta e extrato"
        onPress={() => router.push("/conta")}
        style={({ pressed }) => [styles.balanceCard, pressed && styles.pressed]}
      >
        <View style={styles.balanceHeader}>
          <Text style={styles.balanceLabel}>Saldo disponível</Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              showBalance ? "Ocultar saldo" : "Mostrar saldo"
            }
            onPress={() => setShowBalance(!showBalance)}
          >
            <Text style={styles.balanceAction}>
              {showBalance ? "Ocultar" : "Mostrar"}
            </Text>
          </Pressable>
        </View>

        <Text style={styles.balanceValue}>
          {showBalance ? balance : "R$ ••••••"}
        </Text>

        <Text style={styles.balanceNote}>
          {/* Conta de empresa aparece como "Conta empresarial" no cartão do saldo. */}
          {conta
            ? `${conta.accountType === "EMPRESARIAL" ? "Conta empresarial" : "Conta"} ${conta.accountNumber}-${conta.accountDigit}`
            : "Informações da conta"}
        </Text>
        <View style={styles.balanceLink}>
          <Text style={styles.balanceLinkText}>Movimentações e extrato</Text>
          <Icon name="chevron-forward" size={16} color={theme.colors.cream} />
        </View>
      </Pressable>

      {/* Atalhos */}
      <Text style={styles.sectionTitle}>Acesso rápido</Text>

      <View style={styles.shortcuts}>
        {shortcuts.map((item) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={item.title}
            onPress={() => router.push(item.route)}
            style={({ pressed }) => [
              styles.shortcut,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.shortcutIcon}>
              <Icon name={item.symbol} size={24} />
            </View>

            <Text style={styles.shortcutTitle}>{item.title}</Text>
          </Pressable>
        ))}
      </View>

      {/* Meus cartões: fica sozinho numa linha larga, embaixo dos atalhos (igual app de banco digital). */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Meus cartões"
        onPress={() => router.push("/cartoes")}
        style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
      >
        <View style={styles.listRowIcon}>
          <Icon name="card-outline" />
        </View>
        <Text style={styles.listRowTitle}>Meus cartões</Text>
        <Text style={styles.listRowArrow}>›</Text>
      </Pressable>

      {/* Seguros: mesma linha larga, logo abaixo dos cartões (vida, celular, cartão e Pix, empresa). */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Seguros"
        onPress={() => router.push("/seguros")}
        style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
      >
        <View style={styles.listRowIcon}>
          <Icon name="shield-checkmark-outline" />
        </View>
        <Text style={styles.listRowTitle}>Seguros</Text>
        <Text style={styles.listRowArrow}>›</Text>
      </Pressable>

      {/* Face Pay e reconhecimento facial: pagar com o rosto e usar o rosto no lugar da senha. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Face Pay e reconhecimento facial"
        onPress={() => router.push("/face-pay")}
        style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
      >
        <View style={styles.listRowIcon}>
          <Icon name="scan-outline" />
        </View>
        <Text style={styles.listRowTitle}>Face Pay</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Configurar reconhecimento facial" onPress={() => router.push("/biometria")} hitSlop={8}>
          <Text style={styles.listRowLink}>Meu rosto</Text>
        </Pressable>
        <Text style={styles.listRowArrow}>›</Text>
      </Pressable>

      {/* Maquininha: o celular vira maquininha para receber (cartão, Pix, Face Pay). "Pagar numa" = o outro lado. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Maquininha"
        onPress={() => router.push("/maquininha")}
        style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
      >
        <View style={styles.listRowIcon}>
          <Icon name="calculator-outline" />
        </View>
        <Text style={styles.listRowTitle}>Maquininha</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Pagar numa maquininha" onPress={() => router.push("/pagar-maquininha")} hitSlop={8}>
          <Text style={styles.listRowLink}>Pagar numa</Text>
        </Pressable>
        <Text style={styles.listRowArrow}>›</Text>
      </Pressable>

      {/* Conta CNPJ acoplada à conta CPF do dono: na empresa, "Acesso do dono"; na pessoa, "Minhas empresas". */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={conta?.accountType === "EMPRESARIAL" ? "Acesso do dono" : "Minhas empresas"}
        onPress={() => router.push("/empresas")}
        style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
      >
        <View style={styles.listRowIcon}>
          <Icon name={conta?.accountType === "EMPRESARIAL" ? "people-outline" : "business-outline"} />
        </View>
        <Text style={styles.listRowTitle}>{conta?.accountType === "EMPRESARIAL" ? "Acesso do dono" : "Minhas empresas"}</Text>
        <Text style={styles.listRowArrow}>›</Text>
      </Pressable>

      {/* Fatura do cartão de crédito: valor da fatura da vez, datas e limite. A setinha abre item por item. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Abrir fatura do cartão"
        onPress={() => router.push("/fatura")}
        style={({ pressed }) => [styles.block, pressed && styles.pressed]}
      >
        <View style={styles.blockHeader}>
          <View style={styles.blockTitleRow}>
            <Icon name="card-outline" />
            <Text style={styles.blockTitle}>Fatura do cartão</Text>
          </View>
          <Icon name="chevron-forward" />
        </View>
        {loading && !invoice ? (
          <ActivityIndicator color={theme.colors.burgundy} />
        ) : !invoice ? (
          <Text style={styles.blockMuted}>Fatura indisponível no momento.</Text>
        ) : (
          (() => {
            const shown = invoice.toPay || invoice.current;
            const usedRatio = invoice.limit.total > 0 ? Math.min(invoice.limit.used / invoice.limit.total, 1) : 0;
            return (
              <>
                <Text style={styles.blockLabel}>
                  {invoice.toPay ? "Fatura fechada" : "Fatura atual"} · {shown.monthName}
                </Text>
                <Text style={styles.blockValue}>{showBalance ? formatCurrency(shown.total) : "R$ ••••"}</Text>
                <Text style={styles.blockMuted}>
                  {invoice.toPay ? `Vence em ${shown.dueDate}` : `Fecha em ${shown.closingDate} · vence em ${shown.dueDate}`}
                </Text>
                {/* Barra do limite: quanto já está usado */}
                <View style={styles.limitTrack}>
                  <View style={[styles.limitFill, { width: `${usedRatio * 100}%` }]} />
                </View>
                <Text style={styles.blockMuted}>
                  Limite disponível {showBalance ? formatCurrency(invoice.limit.available) : "R$ ••••"}
                </Text>
              </>
            );
          })()
        )}
      </Pressable>

      {/* Lembretes: o que vence nos próximos 7 dias. A setinha abre a tela para ver e configurar tudo. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Abrir lembretes"
        onPress={() => router.push("/lembretes")}
        style={({ pressed }) => [styles.block, pressed && styles.pressed]}
      >
        <View style={styles.blockHeader}>
          <View style={styles.blockTitleRow}>
            <Icon name="notifications-outline" />
            <Text style={styles.blockTitle}>Próximos {reminders?.windowDays || 7} dias</Text>
          </View>
          <Icon name="chevron-forward" />
        </View>
        {loading && !reminders ? (
          <ActivityIndicator color={theme.colors.burgundy} />
        ) : !reminders ? (
          <Text style={styles.blockMuted}>Lembretes indisponíveis no momento.</Text>
        ) : reminders.items.length === 0 ? (
          <Text style={styles.blockMuted}>Nada para pagar nos próximos dias.</Text>
        ) : (
          <>
            {reminders.items.slice(0, 3).map((r, i) => (
              <View key={`${r.kind}${r.id || ""}${r.date}${i}`} style={styles.reminderRow}>
                <View style={[styles.reminderDot, r.overdue && styles.reminderDotLate]} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.reminderTitle} numberOfLines={1}>{r.title}</Text>
                  <Text style={styles.blockMuted}>
                    {r.overdue ? "Venceu" : r.daysLeft === 0 ? "Vence hoje" : r.daysLeft === 1 ? "Vence amanhã" : `Vence em ${r.date}`}
                    {r.automaticDebit ? " · débito automático" : ""}
                  </Text>
                </View>
                {r.amount !== null && (
                  <Text style={styles.reminderAmount}>{showBalance ? formatCurrency(r.amount) : "R$ ••"}</Text>
                )}
              </View>
            ))}
            {reminders.items.length > 3 && (
              <Text style={styles.blockMore}>+ {reminders.items.length - 3} lembrete(s)</Text>
            )}
          </>
        )}
      </Pressable>

      {error ? (
        <Pressable onPress={loadDashboard} style={{ alignItems: "center", marginTop: 8 }}>
          <Text style={{ color: theme.colors.wine, textAlign: "center" }}>{error}</Text>
          <Text style={[styles.blockMore, { marginTop: 6 }]}>Tentar novamente</Text>
        </Pressable>
      ) : null}

      <Text style={styles.footer}>
        Parabon Bank · Protótipo acadêmico
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // Link "Movimentações e extrato" dentro do cartão do saldo.
  balanceLink: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: theme.spacing.md },
  balanceLinkText: { color: theme.colors.cream, fontSize: 13, fontWeight: "700" },

  // Blocos Fatura e Lembretes (mesmo branco arredondado do resto do app).
  block: { backgroundColor: theme.colors.white, borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.md },
  blockHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: theme.spacing.sm },
  blockTitleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  blockTitle: { color: theme.colors.espresso, fontSize: 16, fontWeight: "700" },
  blockLabel: { color: theme.colors.espresso, fontSize: 13 },
  blockValue: { color: theme.colors.burgundy, fontSize: 26, fontWeight: "700", marginVertical: 2 },
  blockMuted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 2 },
  blockMore: { color: theme.colors.burgundy, fontSize: 13, fontWeight: "700", marginTop: 6 },
  limitTrack: { height: 6, borderRadius: 3, backgroundColor: theme.colors.cream, overflow: "hidden", marginTop: 10 },
  limitFill: { height: 6, borderRadius: 3, backgroundColor: theme.colors.burgundy },
  reminderRow: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 6 },
  reminderDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: theme.colors.burgundy },
  reminderDotLate: { backgroundColor: theme.colors.wine, width: 10, height: 10, borderRadius: 5 },
  reminderTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  reminderAmount: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },

  screen: {
    flex: 1,
    backgroundColor: theme.colors.cream,
  },

  content: {
    paddingHorizontal: theme.spacing.lg,
    paddingTop: theme.spacing.xl,
    paddingBottom: theme.spacing.xl,
  },

  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: theme.spacing.lg,
  },

  brand: {
    color: theme.colors.wine,
    fontSize: theme.fontSize.small,
    fontWeight: theme.fontWeight.bold,
    letterSpacing: 2,
    marginBottom: theme.spacing.sm,
  },

  greeting: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.title,
    fontWeight: theme.fontWeight.bold,
  },

  subtitle: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.small,
    marginTop: theme.spacing.xs,
  },

  avatar: {
    width: 48,
    height: 48,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.roseDust,
    alignItems: "center",
    justifyContent: "center",
  },

  // Engrenagem pequena no canto da letra: mostra que dá para tocar.
  avatarGear: {
    position: "absolute",
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: theme.colors.burgundy,
    borderWidth: 2,
    borderColor: theme.colors.cream,
    alignItems: "center",
    justifyContent: "center",
  },

  avatarText: {
    color: theme.colors.burgundy,
    fontSize: theme.fontSize.large,
    fontWeight: theme.fontWeight.bold,
  },

  balanceCard: {
    backgroundColor: theme.colors.burgundy,
    borderRadius: theme.radius.large,
    padding: theme.spacing.lg,
    marginBottom: theme.spacing.xl,
  },

  balanceHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },

  balanceLabel: {
    color: theme.colors.cream,
    fontSize: theme.fontSize.small,
  },

  balanceAction: {
    color: theme.colors.roseDust,
    fontSize: theme.fontSize.small,
    fontWeight: theme.fontWeight.medium,
  },

  balanceValue: {
    color: theme.colors.white,
    fontSize: 30,
    fontWeight: theme.fontWeight.bold,
    marginTop: theme.spacing.md,
  },

  balanceNote: {
    color: theme.colors.roseDust,
    fontSize: 12,
    marginTop: theme.spacing.sm,
  },

  sectionTitle: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.large,
    fontWeight: theme.fontWeight.bold,
  },

  shortcuts: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: theme.spacing.sm,
    marginTop: theme.spacing.md,
    marginBottom: theme.spacing.xl,
  },

  shortcut: {
    flex: 1,
    alignItems: "center",
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.xs,
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large,
  },

  shortcutIcon: {
    width: 44,
    height: 44,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cream,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: theme.spacing.sm,
  },

  shortcutSymbol: {
    color: theme.colors.burgundy,
    fontSize: 26,
    fontWeight: theme.fontWeight.bold,
  },

  shortcutTitle: {
    color: theme.colors.espresso,
    fontSize: 12,
    fontWeight: theme.fontWeight.medium,
    textAlign: "center",
  },

  // Linha larga (Meus cartões): ícone à esquerda, texto e seta para a direita.
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large,
    paddingVertical: theme.spacing.md,
    paddingHorizontal: theme.spacing.md,
    marginTop: -theme.spacing.md,
    marginBottom: theme.spacing.xl,
  },

  listRowIcon: {
    width: 36,
    height: 36,
    borderRadius: theme.radius.pill,
    backgroundColor: theme.colors.cream,
    alignItems: "center",
    justifyContent: "center",
    marginRight: theme.spacing.md,
  },

  listRowSymbol: {
    color: theme.colors.burgundy,
    fontSize: 20,
    fontWeight: theme.fontWeight.bold,
  },

  listRowTitle: {
    flex: 1,
    color: theme.colors.espresso,
    fontSize: 15,
    fontWeight: theme.fontWeight.medium,
  },

  listRowLink: { color: theme.colors.burgundy, fontSize: 12, fontWeight: "700", marginRight: 8 },
  listRowArrow: {
    color: theme.colors.burgundy,
    fontSize: 24,
  },

  sectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: theme.spacing.sm,
    marginBottom: theme.spacing.md,
  },

  demoLabel: {
    color: theme.colors.wine,
    fontSize: 10,
    fontWeight: theme.fontWeight.bold,
    letterSpacing: 1,
  },

  transactionsCard: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large,
    paddingHorizontal: theme.spacing.md,
  },

  transaction: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: theme.spacing.md,
    gap: theme.spacing.sm,
  },

  transactionIcon: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },

  incomeIcon: {
    backgroundColor: "#E2F3E8",
  },

  expenseIcon: {
    backgroundColor: "#F5E3E4",
  },

  transactionSymbol: {
    color: theme.colors.espresso,
    fontSize: 22,
    fontWeight: theme.fontWeight.bold,
  },

  transactionInfo: {
    flex: 1,
  },

  transactionTitle: {
    color: theme.colors.espresso,
    fontSize: theme.fontSize.small,
    fontWeight: theme.fontWeight.bold,
  },

  transactionDescription: {
    color: theme.colors.espresso,
    fontSize: 11,
    marginTop: theme.spacing.xs,
  },

  transactionAmount: {
    fontSize: 12,
    fontWeight: theme.fontWeight.bold,
  },

  incomeText: {
    color: "#247A45",
  },

  expenseText: {
    color: theme.colors.wine,
  },

  separator: {
    height: 1,
    backgroundColor: theme.colors.cream,
  },

  footer: {
    color: theme.colors.espresso,
    fontSize: 11,
    textAlign: "center",
    marginTop: theme.spacing.xl,
  },

  pressed: {
    opacity: 0.75,
  },
});
