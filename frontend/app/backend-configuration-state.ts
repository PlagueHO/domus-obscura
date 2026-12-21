import type { ConfigurationSection } from "../src/generated/ConfigurationSection";

export const configurationSections = [
  {
    id: "general",
    title: "General",
    group: "Core application",
    description: "General settings define the server address and browser access.",
  },
  {
    id: "identity",
    title: "Identity",
    group: "Core application",
    description: "Identity settings define Microsoft Entra sign-in and administrator access.",
  },
  {
    id: "tls",
    title: "TLS",
    group: "Core application",
    description: "TLS settings define how the server secures HTTPS connections.",
  },
  {
    id: "storage",
    title: "Storage/cache",
    group: "Core application",
    description: "Storage and cache settings define where application data is kept.",
  },
  {
    id: "music_providers",
    title: "Services",
    group: "Media · Music",
    description: "Manage links to artist photos from Wikimedia Commons.",
  },
  {
    id: "music_acquisition",
    title: "Soulseek",
    group: "Media · Music",
    description: "Manage the Soulseek account used for music acquisition.",
  },
  {
    id: "music_sharing",
    title: "Sharing",
    group: "Media · Music",
    description: "Sharing settings define which library folders can be shared through Soulseek.",
  },
] as const satisfies readonly {
  id: ConfigurationSection;
  title: string;
  group: string;
  description: string;
}[];
