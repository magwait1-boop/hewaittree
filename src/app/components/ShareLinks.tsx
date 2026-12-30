import {measure, measureDestination} from '@/lib/siteProfile';
import {readPersonHash} from '@/lib/heritage';
import { createPortal } from 'react-dom';
import { useState } from 'react';
import { Share2, Copy, MessageCircle, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { shareLinks, readBranch } from '@/lib/familyContent';
import FeedbackDialog from './FeedbackDialog';

export default function ShareLinks({
  hash,
  label,
  quickCopy,
  text,
}: {
  hash: string;
  label: string;
  quickCopy?: boolean;
  text?: string;
}) {
  const [open, setOpen] = useState(false);
  const links = shareLinks(
    typeof window === 'undefined' ? 'https://example.invalid' : window.location.href,
    hash, text
  );
  function shared() {
    measure('share');
    measureDestination(readPersonHash(hash) || readBranch(hash), 'share');
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(links.url); shared();
      toast.success('تم نسخ الرابط');
    } catch {
      window.prompt('انسخ الرابط', links.url);
    }
  }
  return (
    <>
      <button type="button" className="share-open" onClick={() => {
        if (quickCopy) measure('card_open');
        setOpen(true);
      }}>
        <Share2 size={17} />
        {label}
      </button>
      {quickCopy && (
        <button type="button" onClick={copy}>
          <Copy size={18} />
          نسخ الرابط
        </button>
      )}
      {open &&
        createPortal(
          <FeedbackDialog title={label} onClose={() => setOpen(false)}>
            <div className="share-panel">
              {text && <p className="whitespace-pre-line">{text}</p>}
              <p>تحمل المعاينة شعار العائلة فقط. يفتح الرابط موضع البطاقة في الشجرة لمن يتلقّاه.</p>
              <a onClick={shared} href={links.whatsapp} target="_blank" rel="noopener noreferrer">
                <MessageCircle />
                واتساب
              </a>
              <a onClick={shared} href={links.facebook} target="_blank" rel="noopener noreferrer">
                <ExternalLink />
                فيسبوك
              </a>
              <button type="button" onClick={copy}>
                <Copy />
                نسخ الرابط
              </button>
              {typeof navigator.share === 'function' && (
                <button
                  onClick={() =>
                    navigator.share({ title: 'شجرة عائلة آل حويت', text, url: links.url }).then(shared).catch((e) => {
                      if (e.name !== 'AbortError') void copy();
                    })
                  }
                >
                  <Share2 />
                  مشاركة عبر الجهاز
                </button>
              )}
            </div>
          </FeedbackDialog>,
          document.querySelector('.family-tree') || document.body
        )}
    </>
  );
}
