// Tela "Conta" (abre tocando no saldo da tela inicial).
//
// No modelo do Nubank, no visual do Parabon:
//   - Saldo disponível em destaque (com o mesmo "esconder" da tela inicial).
//   - Duas abas:
//       Para usar  quanto dá para gastar agora: saldo, limite da conta e limite disponível do cartão.
//       Usado      quanto saiu no mês, por categoria, comparando com o mês anterior (dá para trocar o mês).
//   - "Retirar extrato": abre o extrato completo (filtros, saldos por dia, PDF e planilha).
//   - "Minhas contestações": acompanhar o que foi contestado (protocolo e situação).
//   - Movimentações dos últimos 30 dias, por dia (as que ficavam na tela inicial). Toque abre o
//     detalhe com comprovante em PDF.
// Tudo vem calculado do servidor.

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import Icon from "../components/Icon";
import { TransactionRow, TransactionSheet } from "../components/Movimentacao";
import { STATEMENT_CATEGORIES, formatCurrency } from "../components/financas";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const mesTexto = (ym) => `${MESES[Number(ym.slice(5, 7)) - 1]} de ${ym.slice(0, 4)}`;
const somarMes = (ym, n) => {
  const [a, m] = ym.split("-").map(Number);
  const t = a * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};

export default function Conta() {
  const router = useRouter();
  const [tab, setTab] = useState("TO_USE");
  const [hidden, setHidden] = useState(false);
  const [month, setMonth] = useState(null);
  const [summary, setSummary] = useState(null); // GET /api/extrato/mes
  const [recent, setRecent] = useState(null); // GET /api/extrato (30 dias)
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [item, setItem] = useState(null);

  const loadMonth = useCallback(async (ym) => {
    try {
      setSummary(await apiRequest(`/api/extrato/mes${ym ? `?month=${ym}` : ""}`));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const [s, r] = await Promise.all([apiRequest("/api/extrato/mes"), apiRequest("/api/extrato")]);
      setSummary(s);
      setMonth(s.month);
      setRecent(r);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  function changeMonth(n) {
    const next = somarMes(month, n);
    if (next > new Date().toISOString().slice(0, 7)) return; // não existe mês futuro
    setMonth(next);
    loadMonth(next);
  }

  const money = (v) => (hidden ? "R$ ••••" : formatCurrency(v));
  const toUse = summary?.toUse;
  const used = summary?.used;
  const change = used && used.previousOut > 0 ? Math.round(((used.out - used.previousOut) / used.previousOut) * 100) : null;
  const maxCat = used ? Math.max(1, ...used.byCategory.map((c) => c.out)) : 1;

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>Conta</Text>
        {recent && (
          <Text style={styles.subtitle}>Agência {recent.account.agency} · Conta {recent.account.number}</Text>
        )}

        {loading && !summary ? (
          <ActivityIndicator size="large" color={theme.colors.burgundy} />
        ) : !summary ? (
          <View style={styles.section}>
            <Text style={styles.error}>{error || "Não foi possível carregar a conta."}</Text>
            <Button title="Tentar novamente" variant="secondary" onPress={load} />
          </View>
        ) : (
          <>
            {/* Saldo */}
            <View style={styles.hero}>
              <View style={styles.rowBetween}>
                <Text style={styles.heroLabel}>Saldo disponível</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={hidden ? "Mostrar valores" : "Esconder valores"} onPress={() => setHidden(!hidden)}>
                  <Icon name={hidden ? "eye-off-outline" : "eye-outline"} color={theme.colors.cream} />
                </Pressable>
              </View>
              <Text style={styles.heroValue}>{money(toUse.balance)}</Text>
            </View>

            {/* Abas Para usar / Usado */}
            <View style={styles.tabs}>
              {[{ k: "TO_USE", t: "Para usar" }, { k: "USED", t: "Usado" }].map((x) => (
                <Pressable key={x.k} onPress={() => setTab(x.k)} style={[styles.tab, tab === x.k && styles.tabOn]}>
                  <Text style={[styles.tabText, tab === x.k && styles.tabTextOn]}>{x.t}</Text>
                </Pressable>
              ))}
            </View>

            {tab === "TO_USE" ? (
              <View style={styles.section}>
                <Line icon="wallet-outline" label="Saldo em conta" value={money(toUse.balance)} />
                <Line icon="shield-outline" label="Limite da conta" value={money(toUse.overdraft)} border />
                {toUse.card && (
                  <Line
                    icon="card-outline"
                    label="Limite disponível do cartão"
                    value={money(toUse.card.available)}
                    note={`Fatura atual ${money(toUse.card.currentInvoice)} · limite total ${money(toUse.card.total)}`}
                    border
                    onPress={() => router.push("/fatura")}
                  />
                )}
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>Total para usar</Text>
                  <Text style={styles.totalValue}>{money(toUse.total)}</Text>
                </View>
              </View>
            ) : (
              <View style={styles.section}>
                {/* Trocar o mês */}
                <View style={styles.monthBar}>
                  <Pressable accessibilityLabel="Mês anterior" onPress={() => changeMonth(-1)} hitSlop={10}>
                    <Icon name="chevron-back" />
                  </Pressable>
                  <Text style={styles.monthText}>{mesTexto(month)}</Text>
                  <Pressable accessibilityLabel="Próximo mês" onPress={() => changeMonth(1)} hitSlop={10}>
                    <Icon name="chevron-forward" />
                  </Pressable>
                </View>

                <Text style={styles.usedLabel}>Saiu da conta</Text>
                <Text style={styles.usedValue}>{money(used.out)}</Text>
                <Text style={styles.muted}>
                  Entrou {money(used.in)}
                  {change !== null ? ` · ${change >= 0 ? "+" : ""}${change}% em relação ao mês anterior` : ""}
                </Text>

                {used.byCategory.length === 0 ? (
                  <Text style={[styles.muted, { marginTop: 12 }]}>Nenhuma movimentação neste mês.</Text>
                ) : (
                  used.byCategory.filter((c) => c.out > 0).map((c) => (
                    <View key={c.category} style={styles.catRow}>
                      <Icon name={(STATEMENT_CATEGORIES[c.category] || STATEMENT_CATEGORIES.OUTROS).icon} size={18} />
                      <View style={{ flex: 1 }}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.catName}>{c.name}</Text>
                          <Text style={styles.catValue}>{money(c.out)}</Text>
                        </View>
                        <View style={styles.catTrack}>
                          <View style={[styles.catFill, { width: `${(c.out / maxCat) * 100}%` }]} />
                        </View>
                        {c.previousOut > 0 && <Text style={styles.muted}>Mês anterior: {money(c.previousOut)}</Text>}
                      </View>
                    </View>
                  ))
                )}
              </View>
            )}

            {/* Retirar extrato */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retirar extrato"
              onPress={() => router.push("/extrato")}
              style={({ pressed }) => [styles.statementButton, pressed && styles.pressed]}
            >
              <View style={styles.statementIcon}>
                <Icon name="document-text-outline" color={theme.colors.cream} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.statementTitle}>Retirar extrato</Text>
                <Text style={styles.statementText}>Qualquer período, filtros, saldo por dia, PDF e planilha.</Text>
              </View>
              <Icon name="chevron-forward" color={theme.colors.cream} />
            </Pressable>

            {/* Minhas contestações */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Minhas contestações"
              onPress={() => router.push("/contestacoes")}
              style={({ pressed }) => [styles.disputesRow, pressed && styles.pressed]}
            >
              <Icon name="alert-circle-outline" />
              <Text style={styles.disputesText}>Minhas contestações</Text>
              <Icon name="chevron-forward" size={16} />
            </Pressable>

            {/* Movimentações recentes */}
            <Text style={styles.groupTitle}>Movimentações (últimos 30 dias)</Text>
            {recent?.days.length === 0 ? (
              <View style={styles.section}>
                <Text style={styles.muted}>Nenhuma movimentação nos últimos 30 dias.</Text>
              </View>
            ) : (
              recent?.days.slice(0, 7).map((d) => (
                <View key={d.day} style={styles.section}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.dayTitle}>{d.date}</Text>
                    <Text style={styles.muted}>Saldo do dia {money(d.endBalance)}</Text>
                  </View>
                  {d.items.map((it) => (
                    <TransactionRow key={it.id} item={it} hidden={hidden} onPress={setItem} />
                  ))}
                </View>
              ))
            )}
            {recent?.days.length > 7 && (
              <Pressable onPress={() => router.push("/extrato")}>
                <Text style={styles.more}>Ver todas no extrato</Text>
              </Pressable>
            )}
          </>
        )}
      </ScrollView>
      <TransactionSheet item={item} onClose={() => setItem(null)} onChanged={load} />
    </View>
  );
}

// Uma linha do "Para usar".
function Line({ icon, label, value, note, border, onPress }) {
  const Conteudo = (
    <View style={[styles.line, border && styles.lineBorder]}>
      <Icon name={icon} size={18} />
      <View style={{ flex: 1 }}>
        <Text style={styles.lineLabel}>{label}</Text>
        {note ? <Text style={styles.muted}>{note}</Text> : null}
      </View>
      <Text style={styles.lineValue}>{value}</Text>
      {onPress && <Icon name="chevron-forward" size={16} />}
    </View>
  );
  return onPress ? <Pressable onPress={onPress}>{Conteudo}</Pressable> : Conteudo;
}

// Mesmos tamanhos e cores das outras telas do app.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 2 },
  error: { color: theme.colors.wine, fontSize: 13, marginVertical: 6 },
  pressed: { opacity: 0.7 },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },

  hero: { backgroundColor: theme.colors.burgundy, borderRadius: 20, padding: theme.spacing.lg, marginBottom: theme.spacing.md },
  heroLabel: { color: theme.colors.roseDust, fontSize: 13 },
  heroValue: { color: theme.colors.white, fontSize: 32, fontWeight: "700", marginTop: 6 },

  tabs: { flexDirection: "row", backgroundColor: theme.colors.white, borderRadius: theme.radius.pill, padding: 4, marginBottom: theme.spacing.md },
  tab: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: theme.radius.pill },
  tabOn: { backgroundColor: theme.colors.burgundy },
  tabText: { color: theme.colors.burgundy, fontWeight: "700" },
  tabTextOn: { color: theme.colors.white },

  line: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 12 },
  lineBorder: { borderTopWidth: 1, borderTopColor: theme.colors.cream },
  lineLabel: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  lineValue: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 8, paddingTop: 12, borderTopWidth: 2, borderTopColor: theme.colors.cream },
  totalLabel: { color: theme.colors.burgundy, fontSize: 15, fontWeight: "700" },
  totalValue: { color: theme.colors.burgundy, fontSize: 20, fontWeight: "700" },

  monthBar: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: theme.spacing.md },
  monthText: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700", textTransform: "capitalize" },
  usedLabel: { color: theme.colors.espresso, fontSize: 13 },
  usedValue: { color: theme.colors.wine, fontSize: 28, fontWeight: "700", marginVertical: 2 },
  catRow: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingTop: 12 },
  catName: { color: theme.colors.espresso, fontSize: 13, fontWeight: "700" },
  catValue: { color: theme.colors.espresso, fontSize: 13 },
  catTrack: { height: 6, borderRadius: 3, backgroundColor: theme.colors.cream, overflow: "hidden", marginTop: 4 },
  catFill: { height: 6, borderRadius: 3, backgroundColor: theme.colors.wine },

  statementButton: {
    flexDirection: "row", alignItems: "center", gap: theme.spacing.md, backgroundColor: theme.colors.burgundy,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.lg,
  },
  statementIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: "rgba(255,255,255,0.12)", alignItems: "center", justifyContent: "center" },
  statementTitle: { color: theme.colors.cream, fontSize: 16, fontWeight: "700" },
  statementText: { color: theme.colors.roseDust, fontSize: 12, marginTop: 2 },

  disputesRow: {
    flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.lg,
  },
  disputesText: { flex: 1, color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  dayTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700" },
  more: { color: theme.colors.burgundy, fontWeight: "700", textAlign: "center", marginTop: 4 },
});
