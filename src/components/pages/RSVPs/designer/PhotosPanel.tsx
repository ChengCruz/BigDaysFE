import type { ReactNode } from "react";
import { ImageSquare, UploadSimple } from "@phosphor-icons/react";

const IMAGE_TYPES = "image/jpeg,image/png,image/webp";

export interface PhotoInDesign {
  id: string;
  src: string;
  alt: string;
  blockId: string;
  where: string;
}

interface Props {
  background: { type: "color" | "image" | "video"; asset: string; color: string };
  photos: PhotoInDesign[];
  onUploadBackground: (file: File) => void;
  onUsePlainColour: () => void;
  onAddPhotos: (files: FileList) => void;
  onOpenPhoto: (blockId: string) => void;
}

function PickButton({ icon, children, multiple, onPick }: { icon: ReactNode; children: ReactNode; multiple?: boolean; onPick: (files: FileList) => void }) {
  return (
    <label className="flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 text-[13px] font-semibold text-gray-700 hover:border-primary hover:text-primary focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary">
      {icon}{children}
      <input type="file" accept={IMAGE_TYPES} multiple={multiple} className="sr-only"
        // Cleared so the same file can be picked again after an undo.
        onChange={(e) => { if (e.target.files?.length) onPick(e.target.files); e.target.value = ""; }} />
    </label>
  );
}

/** Every picture in the invitation, using the designer's existing upload handlers. */
export function PhotosPanel({ background, photos, onUploadBackground, onUsePlainColour, onAddPhotos, onOpenPhoto }: Props) {
  const showsMedia = background.type !== "color" && !!background.asset;
  return (
    <div data-testid="photos-panel" className="flex-1 space-y-6 overflow-y-auto p-4">
      <section>
        <h3 className="text-[13px] font-semibold text-gray-800">Page background</h3>
        <div className="mt-2 h-28 overflow-hidden rounded-lg ring-1 ring-black/10" style={{ background: background.color }}>
          {showsMedia && (background.type === "video"
            ? <video src={background.asset} muted playsInline className="h-full w-full object-cover" />
            : <img src={background.asset} alt="Current page background" className="h-full w-full object-cover" />)}
        </div>
        <div className="mt-2 space-y-2">
          <PickButton icon={<UploadSimple size={16} />} onPick={(f) => onUploadBackground(f[0]!)}>
            {showsMedia ? "Change background" : "Upload background"}
          </PickButton>
          {showsMedia && (
            <button type="button" onClick={onUsePlainColour} className="min-h-[36px] w-full text-xs font-semibold text-gray-500 hover:text-primary">
              Use a plain colour instead
            </button>
          )}
        </div>
      </section>

      <section>
        <h3 className="text-[13px] font-semibold text-gray-800">Photos in your invitation</h3>
        {photos.length === 0 ? (
          <p className="mt-1 text-xs text-gray-500">None yet. Add one and it becomes its own block.</p>
        ) : (
          <ul className="mt-2 grid grid-cols-3 gap-2">
            {photos.map((p) => (
              <li key={`${p.blockId}-${p.id}`}>
                <button type="button" onClick={() => onOpenPhoto(p.blockId)} aria-label={`Show ${p.alt || "photo"} in ${p.where}`} title={p.where}
                  className="block aspect-square w-full overflow-hidden rounded-md ring-1 ring-black/10 hover:ring-2 hover:ring-primary focus-visible:outline-2 focus-visible:outline-primary">
                  <img src={p.src} alt="" className="h-full w-full object-cover" loading="lazy" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3">
          <PickButton icon={<ImageSquare size={16} />} multiple onPick={onAddPhotos}>Add photos</PickButton>
        </div>
        <p className="mt-2 text-[11px] text-gray-500">JPG, PNG or WebP. Uploaded when you save.</p>
      </section>
    </div>
  );
}
