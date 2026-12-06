/**
 * lib/anchor.ts — on-chain anchoring + Blinks (Solana Actions).
 *
 * Two on-chain primitives, chosen for zero-cost demos:
 *  1. SPL Memo transaction containing the report hash → public, permanent
 *     "the audit existed at this time" record.
 *  2. Solana Action endpoint returning a verify-transaction: a wallet (or X's
 *     Blink support) turns the URL into an interactive "Verify this receipt"
 *     button; the signer's wallet address becomes a cryptographic endorsement.
 *
 * On devnet we sign with a throwaway keypair (publishing a devnet-only secret
 * is explicitly fine and expected for hackathon demos — judges run locally).
 */

import { Keypair, Transaction, TransactionInstruction, PublicKey, SystemProgram, ComputeBudgetProgram, clusterApiUrl, Connection } from '@solana/web3.js';
import bs58 from 'bs58';

const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

export function devnetKeypair(): Keypair {
  const env = process.env.DEVNET_ANCHOR_KEYPAIR; // bs58 secret; demo fallback below
  if (env) return Keypair.fromSecretKey(bs58.decode(env));
  return Keypair.generate(); // devnet demo: ephemeral identity is honest and free
}

export interface AnchorResult {
  cluster: 'devnet' | 'mainnet-beta';
  txId: string;
  explorer: string;
}

/** Build a signed memo tx anchoring a report hash, signed by the given keypair. */
export async function buildAnchorTx(reportHash: string, signer: Keypair, cluster: 'devnet' | 'mainnet-beta' = 'devnet'): Promise<Transaction> {
  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 20_000 }));
  tx.add(new TransactionInstruction({
    programId: MEMO_PROGRAM,
    keys: [{ pubkey: signer.publicKey, isSigner: true, isWritable: false }],
    data: Buffer.from(`receipts:verify ${reportHash}`, 'utf-8'),
  }));
  const conn = new Connection(clusterApiUrl(cluster), 'confirmed');
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = signer.publicKey;
  tx.sign(signer);
  return tx;
}

export async function anchorOnDevnet(reportHash: string): Promise<AnchorResult> {
  const kp = devnetKeypair();
  const conn = new Connection(clusterApiUrl('devnet'), 'confirmed');
  // fund demo identity if needed (devnet airdrop is free and instant-ish)
  const bal = await conn.getBalance(kp.publicKey);
  if (bal < 5_000_000) {
    const sig = await conn.requestAirdrop(kp.publicKey, 2_000_000_000);
    await conn.confirmTransaction(sig, 'confirmed');
  }
  const tx = await buildAnchorTx(reportHash, kp, 'devnet');
  const txId = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false });
  await conn.confirmTransaction(txId, 'confirmed');
  return { cluster: 'devnet', txId, explorer: `https://explorer.solana.com/tx/${txId}?cluster=devnet` };
}

/** Solana Actions response (Blink) for a wallet to sign a verify receipt. */
export function actionResponse(baseUrl: string, reportHash: string, cluster: 'devnet' | 'mainnet-beta') {
  return {
    label: 'Verify this audit receipt',
    icon: `${baseUrl}/icon.svg`,
    actions: [
      {
        label: `Sign "I verified ${reportHash.slice(0, 14)}…"`,
        type: 'transaction',
        href: `${baseUrl}/api/actions/verify?hash=${encodeURIComponent(reportHash)}&cluster=${cluster}`,
      },
      { label: 'View report', type: 'link', href: `${baseUrl}/report/${reportHash}` },
    ],
  };
}

/** Build the unsigned verify transaction served to the signer's wallet. */
export async function buildVerifyTxForSigner(reportHash: string, signer: PublicKey, cluster: 'devnet' | 'mainnet-beta'): Promise<string> {
  const tx = new Transaction();
  tx.add(new TransactionInstruction({
    programId: MEMO_PROGRAM,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(`receipts:attest ${reportHash} by ${signer.toBase58().slice(0, 8)}…`, 'utf-8'),
  }));
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 20_000 }));
  const conn = new Connection(clusterApiUrl(cluster), 'confirmed');
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.feePayer = signer;
  return bs58.encode(tx.serialize({ requireAllSignatures: false, verifySignatures: false }));
}
