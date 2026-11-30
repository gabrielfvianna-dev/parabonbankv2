// Tela "Seguros" (a lista), no modelo do Nubank adaptado ao visual do Parabon.
//
// Em cima, "Seus seguros": cada apólice numa linha (nome, o que está segurado, mensalidade e selo
// Ativo/Suspenso). Embaixo, "Para você": os seguros que esta conta pode contratar, com uma frase
// curta e o "a partir de R$ X/mês" (preço calculado pelo servidor). Conta CPF vê vida, celular e
// cartão e Pix; conta CNPJ vê cartão e Pix e empresa.
// Cada oferta mostra uma ilustração do seguro (unDraw, ver components/seguros.js).
// Tocar numa apólice abre o detalhe (app/seguro.js); tocar numa oferta abre a contratação
// passo a passo (app/seguro-contratar.js).

import { useFocusEffect, useRouter } from "expo-router";
import { Image } from "expo-image";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Icon from "../components/Icon";
import Button from "../components/Button";
import { POLICY_STATUS, PRODUCT_INFO, formatCurrency } from "../components/seguros";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

export default function Seguros() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      setData(await apiRequest("/api/seguros"));
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Recarrega sempre que a tela volta a aparecer (ex.: depois de contratar ou cancelar).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>Seguros</Text>
      <Text style={styles.subtitle}>Proteção para você, seu celular, seu dinheiro e sua empresa.</Text>

      {loading && !data ? (
        <ActivityIndicator size="large" color={theme.colors.burgundy} style={{ marginTop: 24 }} />
      ) : !data ? (
        // Não carregou: mostra o motivo e deixa tentar de novo.
        <View style={styles.section}>
          <Text style={styles.error}>{error || "Não foi possível carregar seus seguros."}</Text>
          <Button title="Tentar novamente" variant="secondary" onPress={load} />
        </View>
      ) : (
        <>
          {/* Seus seguros */}
          {data.policies.length > 0 && (
            <View style={styles.group}>
              <Text style={styles.groupTitle}>Seus seguros</Text>
              {data.policies.map((p) => {
                const info = PRODUCT_INFO[p.product];
                const tag = POLICY_STATUS[p.status];
                return (
                  <Pressable
                    key={p.id}
                    accessibilityRole="button"
                    accessibilityLabel={p.name}
                    onPress={() => router.push({ pathname: "/seguro", params: { id: String(p.id) } })}
                    style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                  >
                    <View style={[styles.rowIcon, { backgroundColor: info.color }]}>
                      <Icon name={info.symbol} color={theme.colors.cream} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{p.name}</Text>
                      <Text style={styles.rowSub} numberOfLines={1}>
                        {p.label} · {formatCurrency(p.monthlyTotal)}/mês
                      </Text>
                    </View>
                    <View style={[styles.tag, tag.dark && styles.tagDark]}>
                      <Text style={[styles.tagText, tag.dark && styles.tagTextDark]}>{tag.text}</Text>
                    </View>
                    <Text style={styles.arrow}>›</Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {/* Para você: o que dá para contratar */}
          <View style={styles.group}>
            <Text style={styles.groupTitle}>Para você</Text>
            {data.offers.map((o) => {
              const info = PRODUCT_INFO[o.product];
              return (
                <Pressable
                  key={o.product}
                  accessibilityRole="button"
                  accessibilityLabel={`Contratar ${o.name}`}
                  disabled={!o.available}
                  onPress={() => router.push({ pathname: "/seguro-contratar", params: { product: o.product } })}
                  style={({ pressed }) => [styles.offer, pressed && styles.pressed, !o.available && styles.disabled]}
                >
                  <View style={styles.offerArt}>
                    <Image source={info.image} style={styles.offerImage} contentFit="contain" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{o.name}</Text>
                    <Text style={styles.offerPitch}>{o.pitch}</Text>
                    {o.available ? (
                      <Text style={styles.offerPrice}>A partir de {formatCurrency(o.fromPrice)}/mês</Text>
                    ) : (
                      <Text style={styles.offerReason}>{o.reason}</Text>
                    )}
                  </View>
                  {o.available && <Text style={styles.arrow}>›</Text>}
                </Pressable>
              );
            })}
          </View>

          <Text style={styles.note}>
            Mensalidade debitada da conta todo mês. Cancele quando quiser; em até 7 dias, devolvemos tudo.
          </Text>
        </>
      )}
    </ScrollView>
  );
}

// Mesmos tamanhos e cores das telas Pix, Pagar e Meus cartões.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large },
  error: { color: theme.colors.wine, fontSize: 14, marginBottom: theme.spacing.md },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },

  group: { marginBottom: theme.spacing.md },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },

  row: {
    flexDirection: "row", alignItems: "center", backgroundColor: theme.colors.white, borderRadius: theme.radius.large,
    padding: theme.spacing.md, marginBottom: theme.spacing.sm, gap: theme.spacing.md,
  },
  offer: {
    flexDirection: "row", alignItems: "center", backgroundColor: theme.colors.white, borderRadius: theme.radius.large,
    padding: theme.spacing.md, marginBottom: theme.spacing.sm, gap: theme.spacing.md,
  },
  rowIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  rowSymbol: { color: theme.colors.cream, fontSize: 18, fontWeight: "700" },
  rowTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  rowSub: { color: theme.colors.espresso, fontSize: 13, marginTop: 2, opacity: 0.7 },
  offerArt: { width: 76, height: 64, borderRadius: theme.radius.medium, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center" },
  offerImage: { width: 66, height: 56 },
  offerPitch: { color: theme.colors.espresso, fontSize: 13, marginTop: 2 },
  offerPrice: { color: theme.colors.burgundy, fontSize: 13, fontWeight: "700", marginTop: 4 },
  offerReason: { color: theme.colors.wine, fontSize: 12, marginTop: 4 },
  tag: { backgroundColor: theme.colors.cream, paddingVertical: 4, paddingHorizontal: 10, borderRadius: theme.radius.pill },
  tagDark: { backgroundColor: theme.colors.espresso },
  tagText: { color: theme.colors.burgundy, fontSize: 11, fontWeight: "700" },
  tagTextDark: { color: theme.colors.white },
  arrow: { color: theme.colors.burgundy, fontSize: 24 },
  note: { color: theme.colors.espresso, fontSize: 12, textAlign: "center", opacity: 0.7, marginTop: theme.spacing.sm },
});
