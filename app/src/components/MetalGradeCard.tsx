import { gradeLabel, gradeSymbol } from '../lib/grading';
import { shortAddress } from '../lib/sui';
import { safeImageUrl } from '../lib/safeUrl';

export default function MetalGradeCard({
  score,
  name,
  image,
  subject,
  serial,
  actions,
}: {
  score: number;
  name: string;
  image?: string;
  subject: string;
  serial?: number;
  actions?: React.ReactNode;
}) {
  const tier = gradeLabel(score).toLowerCase();
  return (
    <div className={`slab-card slab-${tier}`}>
      <div className="slab-frame">
        <div className="slab-label">
          <span>FTW</span>
          <span>{gradeLabel(score)}</span>
        </div>
        <div className="slab-art">
          {image ? (
            <img referrerPolicy="no-referrer" src={safeImageUrl(image)} alt="" />
          ) : (
            <span>{gradeSymbol(score)}</span>
          )}
        </div>
        <div className={`slab-grade ${tier}`}>{gradeSymbol(score)}</div>
        <div className="slab-meta">
          <strong>{name}</strong>
          <span className="hint">
            {serial ? `#${serial} · ` : ''}
            {gradeLabel(score)}
          </span>
          <span className="hint mono">{shortAddress(subject)}</span>
        </div>
      </div>
      {actions ? <div className="slab-actions">{actions}</div> : null}
    </div>
  );
}
