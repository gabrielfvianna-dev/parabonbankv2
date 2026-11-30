// Tela "Empresas": conta CNPJ acoplada à conta CPF do dono (somente leitura).
//
// Na conta da EMPRESA (CNPJ): "Acesso do dono". Convida o dono pelo CPF (com a senha da empresa),
//   acompanha os convites e encerra o acesso quando quiser.
// Na conta do DONO (CPF): os convites que chegaram (aceitar ou recusar, com a senha) e
//   "Minhas empresas": toque para ver a empresa e tirar relatórios. Dá para sair quando quiser.
// O dono NUNCA opera a empresa por aqui: só vê e gera relatórios (o servidor garante isso).

import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import Button from "../components/Button";
import FaceButton from "../components/FaceButton";
import Icon from "../components/Icon";
import Input from "../components/Input";
import { PasswordModal, formatCpf } from "../components/cartoes";
import theme from "../constants/theme";
import { apiRequest } from "../services/api";

const STATUS = {
  PENDING: { text: "Aguardando o dono aceitar", color: theme.colors.burgundy },
  ACTIVE: { text: "Com acesso (somente leitura)", color: "#247A45" },
  DECLINED: { text: "Convite recusado", color: theme.colors.wine },
  ENDED: { text: "Acesso encerrado", color: theme.colors.espresso },
};
const quando = (dt) => (dt ? `${dt.slice(8, 10)}/${dt.slice(5, 7)}/${dt.slice(0, 4)}` : "");

export default function Empresas() {
  const router = useRouter();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [cpf, setCpf] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState({});
  const [sending, setSending] = useState(false);
  const [passwordAsk, setPasswordAsk] = useState(null);

  const load = useCallback(async () => {
    try {
      setError("");
      setData(await apiRequest("/api/empresas"));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function invite() {
    try {
      setSending(true);
      setErrors({});
      const r = await apiRequest("/api/empresas/convidar", { method: "POST", body: JSON.stringify({ cpf, password }) });
      setCpf("");
      setPassword("");
      Alert.alert("Convite enviado", r.message);
      await load();
    } catch (e) {
      setErrors(e.errors || { general: e.message });
    } finally {
      setSending(false);
    }
  }

  // Aceitar, recusar ou encerrar: sempre com a senha (ou o rosto).
  function askPassword(title, path, after) {
    setPasswordAsk({
      title,
      action: async (pwd) => {
        const r = await apiRequest(path, { method: "POST", body: JSON.stringify({ password: pwd }) });
        Alert.alert("Empresas", r.message);
        await load();
        after?.();
      },
    });
  }

  const empresa = data?.personType === "PJ";

  return (
    <View style={styles.container}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" accessibilityLabel="Voltar" onPress={() => router.back()}>
          <Text style={styles.back}>← Voltar</Text>
        </Pressable>
        <Text style={styles.title}>{empresa ? "Acesso do dono" : "Minhas empresas"}</Text>
        <Text style={styles.subtitle}>
          {empresa
            ? "O dono acompanha a empresa pela conta CPF dele: vê tudo e tira relatórios, sem fazer operações."
            : "Empresas que deram acesso a você: veja tudo e tire relatórios, sem fazer operações."}
        </Text>

        {!data ? (
          error ? (
            <View style={styles.section}>
              <Text style={styles.error}>{error}</Text>
              <Button title="Tentar novamente" variant="secondary" onPress={load} />
            </View>
          ) : (
            <ActivityIndicator size="large" color={theme.colors.burgundy} />
          )
        ) : empresa ? (
          <>
            {/* Convidar o dono */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Convidar o dono</Text>
              <Input label="CPF do dono" value={cpf} onChangeText={(t) => setCpf(formatCpf(t))} keyboardType="number-pad" error={errors.cpf} maxLength={14} />
              <Input label="Senha da empresa" value={password} onChangeText={setPassword} secureTextEntry error={errors.password} />
              <FaceButton action="EMPRESA" onToken={setPassword} />
              {errors.general ? <Text style={styles.error}>{errors.general}</Text> : null}
              <Button title="Enviar convite" onPress={invite} loading={sending} />
            </View>

            {/* Donos e convites */}
            <Text style={styles.groupTitle}>Donos e convites</Text>
            {data.owners.length === 0 ? (
              <View style={styles.section}>
                <Text style={styles.muted}>Nenhum dono convidado ainda.</Text>
              </View>
            ) : (
              data.owners.map((o) => {
                const s = STATUS[o.status];
                const canEnd = o.status === "PENDING" || o.status === "ACTIVE";
                return (
                  <View key={o.id} style={styles.row}>
                    <View style={styles.rowIcon}><Icon name="person-outline" size={18} /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{o.name || "Convite enviado"}</Text>
                      <Text style={styles.muted}>CPF {o.cpf} · desde {quando(o.invitedAt)}</Text>
                      <Text style={[styles.status, { color: s.color }]}>{s.text}</Text>
                    </View>
                    {canEnd && (
                      <Pressable onPress={() => askPassword("Encerrar acesso do dono", `/api/empresas/vinculos/${o.id}/encerrar`)}>
                        <Text style={styles.danger}>Encerrar</Text>
                      </Pressable>
                    )}
                  </View>
                );
              })
            )}
          </>
        ) : (
          <>
            {/* Convites que chegaram */}
            {data.invites.length > 0 && (
              <>
                <Text style={styles.groupTitle}>Convites</Text>
                {data.invites.map((c) => (
                  <View key={c.id} style={styles.section}>
                    <Text style={styles.rowTitle}>{c.company}</Text>
                    <Text style={styles.muted}>Quer dar a você acesso de leitura à conta da empresa (desde {quando(c.invitedAt)}).</Text>
                    <View style={styles.inviteButtons}>
                      <View style={{ flex: 1 }}>
                        <Button title="Aceitar" onPress={() => askPassword(`Aceitar ${c.company}`, `/api/empresas/vinculos/${c.id}/aceitar`)} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Button title="Recusar" variant="secondary" onPress={() => askPassword(`Recusar ${c.company}`, `/api/empresas/vinculos/${c.id}/recusar`)} />
                      </View>
                    </View>
                  </View>
                ))}
              </>
            )}

            {/* Minhas empresas */}
            <Text style={styles.groupTitle}>Empresas com acesso</Text>
            {data.companies.length === 0 ? (
              <View style={styles.section}>
                <Text style={styles.muted}>
                  Nenhuma empresa ainda. Peça para a empresa entrar na conta CNPJ, abrir "Acesso do dono" e convidar o seu CPF.
                </Text>
              </View>
            ) : (
              data.companies.map((e) => (
                <Pressable
                  key={e.linkId}
                  onPress={() => router.push({ pathname: "/empresa", params: { id: String(e.companyId), linkId: String(e.linkId) } })}
                  style={({ pressed }) => [styles.row, pressed && styles.pressed]}
                >
                  <View style={styles.rowIcon}><Icon name="business-outline" size={18} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{e.name}</Text>
                    <Text style={styles.muted}>Somente leitura · desde {quando(e.since)}</Text>
                  </View>
                  <Icon name="chevron-forward" size={16} />
                </Pressable>
              ))
            )}
          </>
        )}
      </ScrollView>
      <PasswordModal ask={passwordAsk} onClose={() => setPasswordAsk(null)} />
    </View>
  );
}

// Mesmos tamanhos e cores das outras telas do app.
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: { color: theme.colors.burgundy, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.lg },
  title: { color: theme.colors.burgundy, fontSize: 30, fontWeight: "700" },
  subtitle: { color: theme.colors.espresso, fontSize: 15, marginTop: 6, marginBottom: theme.spacing.lg },
  section: { backgroundColor: theme.colors.white, padding: theme.spacing.md, borderRadius: theme.radius.large, marginBottom: theme.spacing.md },
  sectionTitle: { color: theme.colors.espresso, fontSize: 16, fontWeight: "700", marginBottom: theme.spacing.md },
  groupTitle: { color: theme.colors.espresso, fontSize: 14, fontWeight: "700", marginBottom: theme.spacing.sm, opacity: 0.7 },
  muted: { color: theme.colors.espresso, fontSize: 12, opacity: 0.75, marginTop: 2 },
  error: { color: theme.colors.wine, fontSize: 13, marginBottom: theme.spacing.sm },
  pressed: { opacity: 0.7 },
  row: {
    flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large, padding: theme.spacing.md, marginBottom: theme.spacing.sm,
  },
  rowIcon: { width: 38, height: 38, borderRadius: 19, backgroundColor: theme.colors.cream, alignItems: "center", justifyContent: "center" },
  rowTitle: { color: theme.colors.espresso, fontSize: 15, fontWeight: "700" },
  status: { fontSize: 12, fontWeight: "700", marginTop: 3 },
  danger: { color: theme.colors.wine, fontWeight: "700", fontSize: 13 },
  inviteButtons: { flexDirection: "row", gap: theme.spacing.sm, marginTop: theme.spacing.md },
});
