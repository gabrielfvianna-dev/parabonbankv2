import { useCallback, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import Button from "../components/Button";
import theme from "../constants/theme";
import { apiRequest, removeToken } from "../services/api";

const formatCPF = (value = "") => {
  const digits = String(value).replace(/\\D/g, "");
  if (digits.length !== 11) return value || "Não informado";
  return digits.replace(/(\\d{3})(\\d{3})(\\d{3})(\\d{2})/, "$1.$2.$3-$4");
};

const formatPhone = (value = "") => {
  const digits = String(value).replace(/\\D/g, "");
  if (digits.length === 11) return digits.replace(/(\\d{2})(\\d{5})(\\d{4})/, "($1) $2-$3");
  if (digits.length === 10) return digits.replace(/(\\d{2})(\\d{4})(\\d{4})/, "($1) $2-$3");
  return value || "Não informado";
};

export default function Perfil() {
  const router = useRouter();
  const [cliente, setCliente] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState("");

  const carregarPerfil = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const dados = await apiRequest("/api/clientes/me");
      setCliente(dados.cliente);
    } catch (err) {
      setError(err.message || "Não foi possível carregar seus dados.");
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      carregarPerfil();
    }, [carregarPerfil])
  );

  async function sairDaConta() {
    try {
      setLoggingOut(true);
      await apiRequest("/api/auth/logout", { method: "POST" });
      await removeToken();
      router.replace("/login");
    } catch (err) {
      Alert.alert("Não foi possível sair", err.message || "Tente novamente.");
    } finally {
      setLoggingOut(false);
    }
  }

  function confirmarLogout() {
    Alert.alert("Sair da conta", "Deseja realmente encerrar sua sessão?", [
      { text: "Cancelar", style: "cancel" },
      { text: "Deslogar", style: "destructive", onPress: sairDaConta },
    ]);
  }

  const inicial = cliente?.fullName?.trim()?.charAt(0)?.toUpperCase() || "U";

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <Pressable onPress={() => router.back()} accessibilityRole="button">
        <Text style={styles.back}>← Voltar</Text>
      </Pressable>

      <Text style={styles.title}>Meu perfil</Text>
      <Text style={styles.subtitle}>Seus dados cadastrais</Text>

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={theme.colors.burgundy} />
          <Text style={styles.loadingText}>Carregando seus dados...</Text>
        </View>
      ) : error ? (
        <View style={styles.infoCard}>
          <Text style={styles.error}>{error}</Text>
          <Button title="Tentar novamente" variant="secondary" onPress={carregarPerfil} />
        </View>
      ) : (
        <>
          <View style={styles.profileHeader}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{inicial}</Text>
            </View>
            <Text style={styles.name}>{cliente?.fullName || "Usuário"}</Text>
            <Text style={styles.caption}>Cliente Parabon Bank</Text>
          </View>

          <View style={styles.infoCard}>
            <InfoRow label="Nome completo" value={cliente?.fullName} />
            <InfoRow label="E-mail" value={cliente?.email} />
            <InfoRow label="CPF" value={formatCPF(cliente?.cpf)} />
            <InfoRow label="Telefone" value={formatPhone(cliente?.phone)} last />
          </View>

          <Button
            title="Deslogar"
            onPress={confirmarLogout}
            loading={loggingOut}
            disabled={loggingOut}
          />
        </>
      )}
    </ScrollView>
  );
}

function InfoRow({ label, value, last }) {
  return (
    <View style={[styles.infoRow, !last && styles.infoDivider]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value || "Não informado"}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.colors.cream },
  content: { padding: theme.spacing.lg, paddingTop: 55, paddingBottom: 48 },
  back: {
    color: theme.colors.burgundy,
    fontSize: 16,
    fontWeight: "700",
    marginBottom: theme.spacing.lg,
  },
  title: {
    color: theme.colors.burgundy,
    fontSize: 30,
    fontWeight: "700",
  },
  subtitle: {
    color: theme.colors.espresso,
    fontSize: 15,
    marginTop: 6,
    marginBottom: theme.spacing.xl,
  },
  profileHeader: { alignItems: "center", marginBottom: theme.spacing.xl },
  avatar: {
    width: 132,
    height: 132,
    borderRadius: 66,
    backgroundColor: theme.colors.roseDust,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: theme.spacing.md,
  },
  avatarText: {
    color: theme.colors.burgundy,
    fontSize: 64,
    fontWeight: "700",
  },
  name: {
    color: theme.colors.espresso,
    fontSize: 21,
    fontWeight: "700",
    textAlign: "center",
  },
  caption: { color: theme.colors.espresso, fontSize: 13, marginTop: 5 },
  infoCard: {
    backgroundColor: theme.colors.white,
    borderRadius: theme.radius.large,
    paddingHorizontal: theme.spacing.md,
    marginBottom: theme.spacing.lg,
  },
  infoRow: { paddingVertical: theme.spacing.md },
  infoDivider: { borderBottomWidth: 1, borderBottomColor: theme.colors.cream },
  infoLabel: {
    color: theme.colors.espresso,
    fontSize: 12,
    marginBottom: 5,
    opacity: 0.7,
  },
  infoValue: { color: theme.colors.espresso, fontSize: 15, fontWeight: "600" },
  loading: { alignItems: "center", padding: theme.spacing.xl },
  loadingText: { color: theme.colors.espresso, marginTop: theme.spacing.md },
  error: { color: theme.colors.wine, textAlign: "center", marginVertical: theme.spacing.md },
});
