import Constants from "expo-constants";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

// Permite configurar um endereço fixo quando necessário (por exemplo, produção).
const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL;

// Durante o desenvolvimento, reutiliza o host que o Expo Go usa para carregar
// o aplicativo. Assim, a troca de rede Wi-Fi não exige editar este arquivo.
const getApiUrl = () => {
  if (configuredApiUrl) {
    return configuredApiUrl.replace(/\/+$/, "");
  }

  const hostUri =
    Constants.expoConfig?.hostUri ??
    Constants.expoGoConfig?.debuggerHost;

  const host = hostUri?.split(":")[0];

  if (host) {
    return `http://${host}:3000`;
  }

  if (Platform.OS === "web") {
    return "http://localhost:3000";
  }

  return null;
};

const API_URL = getApiUrl();

const REFRESH_TOKEN_KEY = "parabon_refresh_token";

// Uma única renovação por vez: o mesmo refresh token não pode ser usado duas vezes.
let renovacaoEmAndamento = null;

async function enviar(endpoint, options, token) {
  const response = await fetch(`${API_URL}${endpoint}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const data = await response.json().catch(() => ({}));

  return { response, data };
}

// Troca o refresh token por um novo par de tokens. Retorna true se conseguiu.
function renovarSessao() {
  if (!renovacaoEmAndamento) {
    renovacaoEmAndamento = (async () => {
      const refreshToken = await SecureStore.getItemAsync(REFRESH_TOKEN_KEY);

      if (!refreshToken) {
        return false;
      }

      const { response, data } = await enviar(
        "/api/auth/refresh",
        { method: "POST", body: JSON.stringify({ refreshToken }) },
        null
      );

      if (!response.ok || !data.token || !data.refreshToken) {
        await removeToken();
        return false;
      }

      await saveToken(data.token);
      await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, data.refreshToken);
      return true;
    })()
      .catch(() => false)
      .finally(() => {
        renovacaoEmAndamento = null;
      });
  }

  return renovacaoEmAndamento;
}

export async function apiRequest(endpoint, options = {}) {
  if (!API_URL) {
    throw new Error(
      "Não foi possível identificar o endereço do backend. " +
        "Inicie o Expo no modo LAN e abra o aplicativo na mesma rede Wi-Fi " +
        "do computador."
    );
  }

  const token = await SecureStore.getItemAsync("parabon_token");

  let { response, data } = await enviar(endpoint, options, token);

  // O servidor só envia este aviso quando barrou a requisição por token
  // vencido ou inválido, antes de executá-la. Por isso é seguro repetir.
  const tokenInvalido = (response.headers.get("WWW-Authenticate") || "").includes(
    "invalid_token"
  );

  if (response.status === 401 && token && tokenInvalido && (await renovarSessao())) {
    const novoToken = await SecureStore.getItemAsync("parabon_token");
    ({ response, data } = await enviar(endpoint, options, novoToken));
  }

  if (!response.ok) {
    const erro = new Error(data.message || "Não foi possível concluir a solicitação.");
    // Erros campo a campo (ex.: { limit: "..." }): a tela pode mostrar cada um embaixo do seu campo.
    erro.errors = data.errors;
    throw erro;
  }

  // O login devolve o refresh token junto com o token; ele é guardado aqui.
  if (data.refreshToken) {
    await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, data.refreshToken);
  }

  return data;
}

export async function saveToken(token) {
  await SecureStore.setItemAsync("parabon_token", token);
}

export async function removeToken() {
  await SecureStore.deleteItemAsync("parabon_token");
  await SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY);
}
