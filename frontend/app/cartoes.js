// Tela "Meus cartões" (a lista), no modelo do Nubank adaptado ao visual do Parabon.
//
// Como o Nubank: os cartões ficam separados em grupos (virtual, temporário 24 h e, na empresa,
// corporativo). Cada grupo mostra os cartões numa linha (nome, final do número, selo) e termina
// com a linha "+ Criar ..." daquele tipo. Não tem botão solto de criar: cria-se dentro do grupo.
// Tocar num cartão abre o detalhe (app/cartao.js); tocar em "+ Criar" abre app/novo-cartao.js.
//
// Visual igual às telas do app (Pix, Pagar): "Voltar", título vinho e blocos brancos.
// Em cima fica o limite que o banco libera (com a conta passo a passo num toque).
//
// Cartão corporativo: a empresa vê os que cadastrou; o FUNCIONÁRIO vê, no app dele, os que a empresa
// cadastrou no CPF dele (com o nome da empresa e o selo "Ativar" até ele ativar). Quem diz de quem é
// cada cartão é o servidor; esta tela só mostra.
//
// Segurança: aqui só aparecem os 4 últimos números. O número inteiro só no detalhe, com a senha.

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Icon from "../components/Icon";
import Button from "../components/Button";
import { CARD_COLORS, LimitPanel, TYPE_INFO, timeLeft } from "../components/cartoes";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

// Título do grupo e texto da linha de criar, por tipo (na ordem em que aparecem).
const GROUPS = {
  VIRTUAL: { title: "Cartão virtual", create: "Criar cartão virtual" },
  VIRTUAL_24H: { title: "Cartão virtual temporário", create: "Criar cartão temporário (24 h)" },
  CORPORATE: { title: "Cartão corporativo", create: "Cadastrar cartão de funcionário" },
};

// O selo da direita: o estado importa mais que o tipo (bloqueado aparece primeiro).
function tagOf(card, now) {
  if (card.status === "BLOCKED") return { text: "Bloqueado", dark: true };
  if (card.status === "REGISTERED") return card.role === "HOLDER" ? { text: "Ativar" } : { text: "Aguardando ativação" };
  if (card.status === "EXPIRED") return { text: "Expirado", dark: true };
  if (card.type === "VIRTUAL_24H") return { text: `24 h · ${timeLeft(card.expiresAt, now)}` };
  if (card.type === "CORPORATE") return { text: "Corporativo" };
  return { text: "Virtual" };
}

export default function Cartoes() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      setData(await apiRequest("/api/cartoes"));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Recarrega sempre que a tela volta a aparecer (ex.: depois de criar ou bloquear).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  // Relógio do selo "24 h" (atualiza a cada 30 segundos).
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const openCard = (id) => router.push({ pathname: "/cartao", params: { id: String(id) } });
  const createCard = (type) => router.push({ pathname: "/novo-cartao", params: { type } });

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>Meus cartões</Text>
      <Text style={styles.subtitle}>Seus cartões e o limite que o banco libera para você.</Text>

      {loading && !data ? (
        <ActivityIndicator size="large" color={theme.colors.burgundy} style={{ marginTop: 24 }} />
      ) : !data ? (
        // Não carregou: mostra o motivo e deixa tentar de novo (nada de tela vazia sem explicação).
        <View style={styles.section}>
          <Text style={styles.error}>{error || "Não foi possível carregar seus cartões."}</Text>
          <Button title="Tentar novamente" variant="secondary" onPress={load} />
        </View>
      ) : (
        <>
          {/* Limite calculado pelo banco */}
          <LimitPanel info={data.creditLimit} />

          {/* Um grupo por tipo: os que esta conta pode criar e, para o funcionário, o corporativo
              que a empresa deu para ele (esse grupo não tem "+ Criar": quem cria é a empresa). */}
          {Object.keys(GROUPS)
            .filter((type) => data.available.some((a) => a.type === type) || data.cards.some((c) => c.type === type))
            .map((type) => {
            const group = GROUPS[type];
            const canCreate = data.available.some((a) => a.type === type);
            const items = data.cards.filter((c) => c.type === type);
            return (
              <View key={type} style={styles.group}>
                <Text style={styles.groupTitle}>{group.title}</Text>

                {items.map((card) => {
                  const tag = tagOf(card, now);
                  return (
                    <Pressable
                      key={card.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${group.title} final ${card.last4}`}
                      onPress={() => openCard(card.id)}
                      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                    >
                      <View style={[styles.rowIcon, { backgroundColor: CARD_COLORS[card.type] }]}>
                        <Icon name={TYPE_INFO[card.type].symbol} color={theme.colors.cream} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.rowTitle} numberOfLines={1}>
                          {card.role === "HOLDER"
                            ? card.companyName
                            : card.type === "CORPORATE"
                              ? card.holderName
                              : card.printedName}
                        </Text>
                        <Text style={styles.rowSub}>
                          •••• {card.last4}
                          {card.role === "HOLDER" ? " · cartão da empresa" : ""}
                        </Text>
                      </View>
                      <View style={[styles.tag, tag.dark && styles.tagDark]}>
                        <Text style={[styles.tagText, tag.dark && styles.tagTextDark]}>{tag.text}</Text>
                      </View>
                      <Text style={styles.arrow}>›</Text>
                    </Pressable>
                  );
                })}

                {/* Criar, dentro do próprio grupo (como no Nubank) */}
                {canCreate && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={group.create}
                  onPress={() => createCard(type)}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={[styles.rowIcon, styles.plusIcon]}>
                    <Icon name="add" size={22} />
                  </View>
                  <Text style={[styles.rowTitle, styles.createText]}>{group.create}</Text>
                  <Text style={styles.arrow}>›</Text>
                </Pressable>
                )}
              </View>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}

// Mesmos tamanhos e cores das telas Pix e Pagar.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large },
  error: { color: theme.colors.wine, fontSize: 14, marginBottom: theme.spacing.md },
  pressed: { opacity: 0.7 },

  group: { marginBottom: theme.spacing.md },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },

  // Linha de cartão: igual à linha "Meus cartões" da tela inicial
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large,
    padding: theme.spacing.md,
    marginBottom: theme.spacing.sm,
    gap: theme.spacing.md,
  },
  rowIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  rowSymbol: { color: theme.colors.cream, fontSize: 18, fontWeight: "700" },
  rowTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  rowSub: { color: theme.colors.espresso, fontSize: 13, marginTop: 2, opacity: 0.7 },
  plusIcon: { backgroundColor: theme.colors.cream },
  plus: { color: theme.colors.burgundy, fontSize: 22, fontWeight: "700" },
  createText: { flex: 1, color: theme.colors.burgundy },
  tag: { backgroundColor: theme.colors.cream, paddingVertical: 4, paddingHorizontal: 10, borderRadius: theme.radius.pill },
  tagDark: { backgroundColor: theme.colors.espresso },
  tagText: { color: theme.colors.burgundy, fontSize: 11, fontWeight: "700" },
  tagTextDark: { color: theme.colors.white },
  arrow: { color: theme.colors.burgundy, fontSize: 24 },
});
