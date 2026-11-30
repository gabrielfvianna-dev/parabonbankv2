import { Stack } from "expo-router";
import { KeyboardAvoidingView, Platform } from "react-native";

export default function RootLayout() {
  // Quando o teclado abre, a tela encolhe para caber acima dele.
  // Assim os campos não ficam escondidos e dá para rolar até o que está sendo digitado.
  // Fica aqui, em volta de tudo, para valer em todas as telas de uma vez.
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === "ios" ? "padding" : "height"}
    >
      <Stack screenOptions={{ headerShown: false }} />
    </KeyboardAvoidingView>
  );
}
