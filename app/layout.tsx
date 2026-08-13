import type { Metadata, Viewport } from "next";
import "./globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#171923" },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL("https://chenguang-ai-ppt.casterh35.chatgpt.site"),
  title: "呈光 AI Studio｜每个细节都可控的 AI 演示工作台",
  description: "从故事线、模板和品牌到页面、区块与元素，使用可审阅 AI 提案制作真正可编辑的专业 PowerPoint。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
  openGraph: {
    title: "呈光 AI Studio｜专业 AI 演示工作台",
    description: "对象级编辑、可视化模板设计、上下文 AI 导演与真实可编辑 PPTX 导出。",
    images: [
      {
        url: "/og.png",
        width: 1728,
        height: 910,
        alt: "呈光 AI 对象级演示编辑器与 AI 差异预览",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "呈光 AI Studio｜专业 AI 演示工作台",
    description: "对象级编辑、可视化模板设计、上下文 AI 导演与真实可编辑 PPTX 导出。",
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
