import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { LogOut } from 'lucide-react';

interface SignOutConfirmModalProps {
  isOpen: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const SignOutConfirmModal: React.FC<SignOutConfirmModalProps> = ({
  isOpen,
  onCancel,
  onConfirm,
}) => {
  // Lock background page scroll and allow Escape key to cancel while open
  useEffect(() => {
    if (!isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onCancel]);

  if (!isOpen || typeof document === 'undefined') {
    return null;
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="signout-modal-title"
      aria-describedby="signout-modal-message"
      onClick={onCancel}
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-slate-950/85 backdrop-blur-md"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl shadow-black/70 overflow-hidden"
      >
        {/* Header & Message */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-rose-500/15 text-rose-400 border border-rose-500/30 flex items-center justify-center shrink-0">
              <LogOut className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3
                id="signout-modal-title"
                className="text-lg font-bold text-white leading-tight tracking-tight"
              >
                Sign Out
              </h3>
              <p className="text-xs font-medium text-slate-400 mt-0.5">
                Confirmation Required
              </p>
            </div>
          </div>

          <p
            id="signout-modal-message"
            className="text-sm text-slate-300 leading-relaxed"
          >
            Are you sure you want to sign out?
          </p>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-4 sm:px-6 bg-slate-950/60 border-t border-slate-800 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-4 bg-slate-800 hover:bg-slate-700 active:bg-slate-600 active:scale-[0.98] text-slate-200 border border-slate-700 text-xs sm:text-sm font-semibold rounded-xl transition flex items-center justify-center whitespace-nowrap cursor-pointer focus:outline-none focus:ring-2 focus:ring-slate-500"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="h-10 px-4 bg-rose-600 hover:bg-rose-500 active:bg-rose-700 active:scale-[0.98] text-white text-xs sm:text-sm font-bold rounded-xl shadow-lg shadow-rose-950/50 transition flex items-center justify-center whitespace-nowrap cursor-pointer focus:outline-none focus:ring-2 focus:ring-rose-400"
          >
            Yes, Sign Out
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
