/**
 * app/antdTheme.ts —— Ant Design 主题配置。
 *
 * 设计原则：**让 antd 组件自动继承现有界面的配色与圆角**，而不是把界面改成 antd 默认皮肤。
 * 因此这里把 styles/style.css 里的 CSS 变量（--accent / --ink / --line / --radius …）
 * 一一映射为 antd 的 design token；后续任何 antd 组件都会自动同色系，无需再逐个调样式。
 *
 * 注意：
 * 1. 不引入 `antd/dist/reset.css` —— 那会重置全局样式并改变现有布局；antd v6 的 CSS-in-JS
 *    只会注入组件自身样式，正好满足「布局不变」。
 * 2. 图标一律继续用 Lucide，不引入 @ant-design/icons；antd 组件里通过
 *    `character` / `prevIcon` / `closeIcon` 等属性传入 Lucide 组件。
 */
import type { ThemeConfig } from 'antd';

/** 与 style.css 的 --sans 保持一致 */
const SANS =
  '-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Segoe UI",sans-serif';

export const antdTheme: ThemeConfig = {
  token: {
    /* 主色与语义色（= --accent / --green / --gold / --danger） */
    colorPrimary: '#7c68a6',
    colorLink: '#7c68a6',
    colorInfo: '#7c68a6',
    colorSuccess: '#6e9887',
    colorWarning: '#c49a52',
    colorError: '#b85464',

    /* 文字（= --ink / --ink-soft / --ink-faint） */
    colorText: '#2f2b3a',
    colorTextSecondary: '#625d72',
    colorTextTertiary: '#9691a6',
    colorTextQuaternary: '#9691a6',

    /* 容器与背景（= --card / --bg / --bg-deep） */
    colorBgContainer: '#fcfbfe',
    colorBgElevated: '#fcfbfe',
    colorBgLayout: '#f3f2f6',
    colorFillSecondary: '#e8e6ef',

    /* 描边（= --line） */
    colorBorder: '#dfdde8',
    colorBorderSecondary: '#dfdde8',

    /* 圆角与字体（= --radius / --sans） */
    borderRadius: 8,
    borderRadiusLG: 10,
    borderRadiusSM: 6,
    fontFamily: SANS,
    fontSize: 14,

    /* 阴影（= --shadow-lg，弹层类组件用） */
    boxShadowSecondary: '0 4px 12px rgba(47,43,58,.08), 0 20px 50px rgba(124,104,166,.16)',
  },
  components: {
    /* 分页：34px 方形按钮 · 8px 圆角 · 描边色与卡片一致（对齐 .page-btn） */
    Pagination: {
      itemSize: 34,
      itemSizeSM: 34,
      itemBg: '#fcfbfe',
      itemActiveBg: '#7c68a6',
      itemLinkBg: '#fcfbfe',
      itemInputBg: '#fcfbfe',
      borderRadius: 8,
    },
    /* 评分：香槟暖金实心星（对齐 .stars .star.on） */
    Rate: {
      starColor: '#c49a52',
      starBg: '#dbd8e6',
      starSize: 15,
    },
    /* 分段控件：药丸形外壳 + 白色滑块（对齐 .book-type-switch） */
    Segmented: {
      trackBg: '#e8e6ef',
      itemColor: '#625d72',
      itemHoverColor: '#2f2b3a',
      itemSelectedBg: '#fcfbfe',
      itemSelectedColor: '#2f2b3a',
      trackPadding: 2,
      borderRadius: 999,
      borderRadiusSM: 999,
    },
    /* 气泡提示：深石板紫灰底 + 白字 + 8px 圆角（对齐 .btn-tooltip） */
    Tooltip: {
      colorBgSpotlight: '#2f2b3a',
      colorTextLightSolid: '#ffffff',
      borderRadius: 8,
      fontSize: 12.5,
    },
  },
};
