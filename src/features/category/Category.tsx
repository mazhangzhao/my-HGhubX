import { lazy, Suspense } from "react";
import { Loader } from "../../shared/ui/ios/effects";
import { IFilm } from "../../shared/ui/icons";
import { usePreferences } from "../../shared/model/store";

const CategoryNew = lazy(() => import("./new/CategoryNew"));
const CategoryLegacy = lazy(() => import("./legacy/CategoryLegacy"));

export const CHANNELS: readonly {
  cate: string;
  name: string;
  Icon: typeof IFilm;
}[] = [];

type CategoryProps = { wide: boolean; active: boolean };

function CategoryLoading() {
  return (
    <div className="flex items-center justify-center py-20">
      <Loader className="w-6 h-6" />
    </div>
  );
}

/**
 * 分类页分发容器：按「显示新版分类」偏好在本地定制版（./new）与上游原版（./legacy）之间切换。
 * 本地定制集中在 new，上游原版集中在 legacy，便于后续合并上游代码时减少冲突。
 */
function Category({ wide, active }: CategoryProps) {
  const { newCategory } = usePreferences();
  const Comp = newCategory ? CategoryNew : CategoryLegacy;
  return (
    <Suspense fallback={<CategoryLoading />}>
      <Comp wide={wide} active={active} />
    </Suspense>
  );
}

/** Standalone channel preview used by the legacy channel-swipe test harness. */
export function ChannelPage({
  cate,
  name,
  onBack,
  wide,
}: {
  cate: string;
  name: string;
  onBack?: () => void;
  wide: boolean;
}) {
  void cate;
  void name;
  void onBack;
  return <Category wide={wide} active />;
}

export default Category;
