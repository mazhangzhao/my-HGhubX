import { api } from "../api/api";
import { tr } from "../i18n";
import { copyText } from "../lib/clipboard";
import { useToast } from "../model/store";
import { IChevR, IInfo } from "./icons";
import { Button } from "./ios/controls";

const ISSUES_URL = "https://github.com/mazhangzhao/my-HGhubX/issues";

export default function ProjectFeedbackButton({ className = "" }: {
  className?: string;
}) {
  const toast = useToast();

  const open = async () => {
    try {
      await api.openUrl(ISSUES_URL);
    } catch {
      try {
        await copyText(ISSUES_URL);
        toast(tr("common.linkCopied"), "ok");
      } catch {
        toast(tr("common.copyFailed"), "info");
      }
    }
  };

  return (
    <Button onClick={() => void open()}
      className={`w-full min-h-11 flex items-center gap-2 rounded-(--r-sm) text-left pressable bg-pc text-on-pc px-2.5 ${className}`}>
      <IInfo size={16} />
      <span className="min-w-0 flex-1 text-[13px] font-semibold">
        {tr("shared.troubleImporting")}
      </span>
      <span className="shrink-0 text-[12px] font-semibold">GitHub Issues</span>
      <IChevR size={14} />
    </Button>
  );
}
