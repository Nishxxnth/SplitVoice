import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';

interface QrCodeProps {
  value: string;
  size?: number;
  label?: string;
}

export const QrCode: React.FC<QrCodeProps> = ({ value, size = 160, label }) => {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [error, setError] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) {
          setDataUrl(url);
          setError('');
        }
      })
      .catch(() => {
        if (!cancelled) setError('Could not generate QR');
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  if (error) return <div className="qr-error">{error}</div>;
  if (!dataUrl) return <div className="qr-loading">Generating QR…</div>;

  return (
    <div className="qr-wrapper">
      <img
        src={dataUrl}
        alt={label || 'UPI Payment QR Code'}
        width={size}
        height={size}
        className="qr-image"
      />
    </div>
  );
};
