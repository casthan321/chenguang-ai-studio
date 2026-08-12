import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "呈光 AI｜一句话生成一份好演示",
  description: "选择模板、连接 AI、导入资料，一键生成可编辑的精美 PowerPoint。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
  openGraph: {
    title: "呈光 AI｜一句话生成一份好演示",
    description: "AI 驱动的开放式 PPT 创作工作台。",
    images: [{ url: "/og.png", width: 1660, height: 948 }],
  },
  twitter: {
    card: "summary_large_image",
    title: "呈光 AI｜一句话生成一份好演示",
    description: "AI 驱动的开放式 PPT 创作工作台。",
    images: ["/og.png"],
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
