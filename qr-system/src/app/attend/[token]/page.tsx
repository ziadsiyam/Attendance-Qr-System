"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase";

function getOrCreateDeviceId(): string {
  if (typeof window === "undefined") return "";
  const key = "qr_attendance_device_id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(key, id);
  }
  return id;
}

export default function StudentAttendPage() {
  const params = useParams();
  const token = params?.token as string;

  const [session, setSession] = useState<any>(null);
  const [sectionName, setSectionName] = useState<string>("");
  const [universityId, setUniversityId] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    async function verifyToken() {
      if (!token) {
        setError("Invalid QR code link.");
        setLoading(false);
        return;
      }

      const { data: sessionData, error: sessionErr } = await supabase
        .from("sessions")
        .select("*")
        .eq("qr_token", token)
        .single();

      if (sessionErr || !sessionData) {
        setError("This QR code has expired or is invalid. Please scan the latest QR on screen.");
        setLoading(false);
        return;
      }

      if (sessionData.status !== "ACTIVE") {
        setError("This attendance session is closed.");
        setLoading(false);
        return;
      }

      setSession(sessionData);

      if (sessionData.section_id) {
        const { data: secData } = await supabase
          .from("sections")
          .select("name")
          .eq("id", sessionData.section_id)
          .single();
        if (secData) setSectionName(secData.name);
      }

      setLoading(false);
    }

    verifyToken();
  }, [token]);

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    const cleanId = universityId.trim();
    if (!cleanId) {
      setError("Please enter your University ID.");
      return;
    }

    setSubmitting(true);

    try {
      // 1. التأكد إن التوكن لسه هو الحالي وماتغيرش
      const { data: latestSession } = await supabase
        .from("sessions")
        .select("id, section_id, qr_token, status")
        .eq("id", session.id)
        .single();

      if (!latestSession || latestSession.status !== "ACTIVE" || latestSession.qr_token !== token) {
        setError("QR code expired! Please scan the new QR code on the projector.");
        setSubmitting(false);
        return;
      }

      // 2. التأكد إن الطالب مسجل في السيكشن ده
      const { data: enrollment } = await supabase
        .from("enrollments")
        .select("university_id")
        .eq("section_id", latestSession.section_id)
        .eq("university_id", cleanId)
        .maybeSingle();

      if (!enrollment) {
        setError("This University ID is not enrolled in this section.");
        setSubmitting(false);
        return;
      }

      // 3. التأكد إنه مسجلش قبل كده في نفس الجلسة
      const { data: alreadyAttended } = await supabase
        .from("attendance")
        .select("id")
        .eq("session_id", latestSession.id)
        .eq("university_id", cleanId)
        .maybeSingle();

      if (alreadyAttended) {
        setSuccessMsg("You are already marked Present for this session.");
        setSubmitting(false);
        return;
      }

      // 4. فحص الجهاز (Flag لو نفس الجهاز سجل لطالب تاني في نفس الجلسة)
      const deviceId = getOrCreateDeviceId();
      const { data: sameDevice } = await supabase
        .from("attendance")
        .select("id")
        .eq("session_id", latestSession.id)
        .eq("device_id", deviceId)
        .limit(1);

      const isFlagged = Boolean(sameDevice && sameDevice.length > 0);

      // 5. تسجيل الحضور
      const { error: insertErr } = await supabase.from("attendance").insert({
        session_id: latestSession.id,
        university_id: cleanId,
        device_id: deviceId,
        method: "QR",
        is_flagged: isFlagged,
        marked_by: null,
      });

      if (insertErr) {
        setError(insertErr.message);
      } else {
        setSuccessMsg("Attendance recorded successfully! You are marked Present.");
        setUniversityId("");
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
        <p className="text-sm font-medium text-gray-600">Verifying QR code...</p>
      </main>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-lg ring-1 ring-gray-200">
        <h1 className="text-2xl font-bold text-gray-900">Student Check-In</h1>
        {sectionName && (
          <p className="mt-1 text-sm font-medium text-blue-600">{sectionName}</p>
        )}
        {session && (
          <p className="mt-0.5 text-xs text-gray-500">
            {session.session_date} · {session.start_time} – {session.end_time}
          </p>
        )}

        {error && (
          <div className="mt-5 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">
            {error}
          </div>
        )}

        {successMsg && (
          <div className="mt-5 rounded-lg bg-green-50 px-4 py-3 text-sm font-medium text-green-700 ring-1 ring-green-200">
            {successMsg}
          </div>
        )}

        {session && !successMsg && (
          <form onSubmit={handleCheckIn} className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="univId"
                className="mb-1 block text-sm font-medium text-gray-700"
              >
                University ID
              </label>
              <input
                id="univId"
                type="text"
                value={universityId}
                onChange={(e) => setUniversityId(e.target.value)}
                required
                placeholder="Enter your University ID"
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-gray-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-200"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-blue-600 py-2.5 font-semibold text-white transition hover:bg-blue-700 disabled:opacity-60"
            >
              {submitting ? "Submitting..." : "Confirm Attendance"}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}