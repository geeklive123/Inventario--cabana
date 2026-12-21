<?php
namespace App\Services;

use App\Models\QrPaymentAttempt;

/** Correlación por qrId conforme a QR Connect 1.4.0, secciones 7.2, 7.4 y anexo 1. */
class QrReferenceVerifier {
    public function verify(QrPaymentAttempt $attempt,array $bankResult): bool {
        $id=$bankResult['bank_qr_id'] ?? null;
        $payment=$bankResult['bank_payment_id'] ?? null;
        return ($bankResult['status'] ?? null)==='paid'
            && is_string($attempt->commercial_reference) && $attempt->commercial_reference!==''
            && is_string($attempt->bank_qr_id) && $attempt->bank_qr_id!==''
            && is_string($id) && hash_equals($attempt->bank_qr_id,$id)
            && ($bankResult['amount_cents'] ?? null)===(int)$attempt->total_cents
            && ($bankResult['currency'] ?? null)===$attempt->currency
            && is_string($payment) && trim($payment)!=='' && strlen($payment)<=190;
    }
}