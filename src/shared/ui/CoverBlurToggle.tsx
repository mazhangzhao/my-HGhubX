import { usePreferences } from "../model/store";
import { tr } from "../i18n";
import { Button } from "./ios/controls";
import coverBlurGold from "../assets/cover-blur-gold.png";
import coverBlurGray from "../assets/cover-blur-gray.png";

/**
 * 封面模糊快捷开关：置于视频源选择胶囊左侧，点击切换 coverBlur。
 * 透明无底；不开启（默认）用金黄睁眼图，开启后用灰色斜杠眼图。
 */
export function CoverBlurToggle({ className = "" }: { className?: string }) {
  const { coverBlur, setCoverBlur } = usePreferences();
  const label = tr("settings.coverBlur");
  const icon = coverBlur ? coverBlurGray : coverBlurGold;
  return (
    <Button
      type="button"
      data-cover-blur-toggle="1"
      aria-pressed={coverBlur}
      aria-label={label}
      title={label}
      onClick={() => setCoverBlur(!coverBlur)}
      className={`ios-icon-button ios-cover-blur-toggle ${coverBlur ? "is-active" : ""} ${className}`.trim()}
    >
      <img src={icon} alt="" draggable={false} className="ios-cover-blur-img" />
    </Button>
  );
}
