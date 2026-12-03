import axios from "axios";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { DeviceEventEmitter, Platform } from "react-native";

export const apiClient = axios.create({
  baseURL: process.env.EXPO_PUBLIC_API_URL?.trim(),
  timeout: 15_000,
  headers: {
    Accept: "application/json",
  },
});

const TOKEN_KEY = "mandi-token";

export async function saveApiToken(token: string): Promise<void> {
  if (Platform.OS === "web") await AsyncStorage.setItem(TOKEN_KEY, token);
  else await SecureStore.setItemAsync(TOKEN_KEY, token);
}

export async function clearApiToken(): Promise<void> {
  if (Platform.OS === "web") await AsyncStorage.removeItem(TOKEN_KEY);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export async function readApiToken(): Promise<string | null> {
  if (Platform.OS === "web") return AsyncStorage.getItem(TOKEN_KEY);
  return SecureStore.getItemAsync(TOKEN_KEY);
}

apiClient.interceptors.request.use((config) => {
  if (!config.baseURL) {
    throw new Error("Set EXPO_PUBLIC_API_URL before making API requests.");
  }
  return config;
});

apiClient.interceptors.request.use(async (config) => {
  const token = await readApiToken();
  if (token) config.headers.Authorization = `Token ${token}`;
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      await clearApiToken();
      DeviceEventEmitter.emit("mandi-session-expired");
    }
    return Promise.reject(error);
  },
);
