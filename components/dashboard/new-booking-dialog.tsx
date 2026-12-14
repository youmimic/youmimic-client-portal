"use client";

import { currentMarket } from "@/lib/market";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm, useWatch, useFieldArray } from "react-hook-form";
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { Check, CircleHelp, Copy, Mail, Plus, X } from "lucide-react";

import {
  createBookingSchema,
  type CreateBookingInput,
  MAX_CAPTURES,
  NOTES_MAX,
  bookingCities,
  CAPITAL_CITY_LABELS,
} from "@/lib/validations/booking";
import { addHoursToTime } from "@/lib/booking-time";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const CONTACT_SALES_SENTINEL = "contact-sales";
const SALES_EMAIL = process.env.NEXT_PUBLIC_SALES_EMAIL ?? "sales@youmimic.com";
const BOOKING_ADDRESS = currentMarket().bookingAddress;

// Returns the earliest bookable date as a YYYY-MM-DD string.
// Advances 3 business days from today, skipping Sat/Sun (no holiday logic).
function minBookingDateISO(): string {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  let businessDaysAdded = 0;
  while (businessDaysAdded < 3) {
    d.setDate(d.getDate() + 1);
    const day = d.getDay(); // 0 = Sun, 6 = Sat
    if (day !== 0 && day !== 6) {
      businessDaysAdded++;
    }
  }
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function NewBookingDialog() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [serverError, setServerError] = useState("");
  const [contactSales, setContactSales] = useState(false);
  const [emailCopied, setEmailCopied] = useState(false);

  const form = useForm<CreateBookingInput>({
    resolver: standardSchemaResolver(createBookingSchema),
    defaultValues: {
      requestedDate: "",
      capturesCount: 1,
      timeStart: "09:00",
      timeEnd: "10:00",
      notes: "",
      participants: [{ firstName: "", contactNumber: "" }],
      suburbOrTown: "",
      stateOrTerritory: "",
      postcode: "",
      addressLine1: "",
      addressLine2: "",
      locationNotes: "",
    },
    mode: "onBlur",
  });

  const { fields, replace } = useFieldArray({
    control: form.control,
    name: "participants",
  });

  const capturesCount = useWatch({
    control: form.control,
    name: "capturesCount",
  });
  const timeStart = useWatch({ control: form.control, name: "timeStart" });
  const notesValue = useWatch({ control: form.control, name: "notes" }) ?? "";
  const notesLength = notesValue.length;
  const captureLocationType = useWatch({
    control: form.control,
    name: "captureLocationType",
  });

  // Auto-compute timeEnd when timeStart or capturesCount changes.
  useEffect(() => {
    if (timeStart && capturesCount) {
      form.setValue(
        "timeEnd",
        addHoursToTime(timeStart, Number(capturesCount)),
        { shouldValidate: false },
      );
    }
  }, [timeStart, capturesCount, form]);

  // Sync participant array length to capturesCount.
  useEffect(() => {
    const count = Number(capturesCount) || 1;
    if (fields.length === count) return;
    replace(
      Array.from({ length: count }, (_, i) => ({
        firstName: fields[i]?.firstName ?? "",
        contactNumber: fields[i]?.contactNumber ?? "",
      })),
    );
  }, [capturesCount, fields, replace]);

  function handleOpenChange(nextOpen: boolean) {
    setOpen(nextOpen);
    if (!nextOpen) {
      form.reset();
      setServerError("");
      setContactSales(false);
      setEmailCopied(false);
    }
  }

  function copyEmail() {
    navigator.clipboard.writeText(SALES_EMAIL).then(() => {
      setEmailCopied(true);
      setTimeout(() => setEmailCopied(false), 2000);
    });
  }

  async function onSubmit(values: CreateBookingInput) {
    if (contactSales) return;
    setServerError("");

    const res = await fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(values),
    });

    if (res.ok) {
      setOpen(false);
      form.reset();
      router.refresh();
      return;
    }

    const data = await res.json().catch(() => ({}));

    if (res.status === 422 && data.fieldErrors) {
      const fieldErrors = data.fieldErrors as Partial<
        Record<keyof CreateBookingInput, string[]>
      >;
      (Object.keys(fieldErrors) as (keyof CreateBookingInput)[]).forEach(
        (field) => {
          const messages = fieldErrors[field];
          if (messages?.[0]) {
            form.setError(field, { message: messages[0] });
          }
        },
      );
      return;
    }

    setServerError(data.error ?? "Something went wrong. Please try again.");
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <Button size="sm" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <Plus aria-hidden="true" />
        New booking
      </Button>

      <DialogContent
        showCloseButton
        className="sm:max-w-md max-h-[90vh] overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>New booking</DialogTitle>
          <DialogDescription>
            Request an avatar capture session by choosing a date, captures, and
            time.
          </DialogDescription>
          <Link
            href="/dashboard/bookings/prepare"
            target="_blank"
            className="text-sm text-primary underline underline-offset-4 hover:text-primary/80"
          >
            Read how to prepare
          </Link>
        </DialogHeader>

        {serverError && (
          <div className="flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-400">
            <p>{serverError}</p>
            <button
              type="button"
              onClick={() => setServerError("")}
              aria-label="Dismiss error"
              className="shrink-0 rounded-sm p-1 text-red-700 transition hover:bg-red-100 dark:text-red-400 dark:hover:bg-red-950/40"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-4"
            noValidate
          >
            {/* Date is hidden in contact-sales mode */}
            {!contactSales && (
              <FormField
                control={form.control}
                name="requestedDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date</FormLabel>
                    <FormControl>
                      <Input type="date" min={minBookingDateISO()} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="capturesCount"
              render={({ field }) => (
                <FormItem>
                  <div className="flex items-center gap-1.5">
                    <FormLabel>Number of captures</FormLabel>
                    <Tooltip>
                      <TooltipTrigger
                        type="button"
                        aria-label="What is a capture?"
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <CircleHelp
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      </TooltipTrigger>
                      <TooltipContent>
                        Select how many avatar capture sessions are needed. Each
                        capture takes 1 hour, so the end time is calculated
                        automatically.
                      </TooltipContent>
                    </Tooltip>
                  </div>
                  <Select
                    value={
                      contactSales
                        ? CONTACT_SALES_SENTINEL
                        : String(field.value)
                    }
                    onValueChange={(val) => {
                      if (val === CONTACT_SALES_SENTINEL) {
                        setContactSales(true);
                        form.reset({
                          requestedDate: "",
                          capturesCount: 1,
                          timeStart: "09:00",
                          timeEnd: "10:00",
                          notes: "",
                          participants: [{ firstName: "", contactNumber: "" }],
                        });
                      } else {
                        setContactSales(false);
                        field.onChange(Number(val));
                      }
                    }}
                    name={field.name}
                  >
                    <FormControl>
                      <SelectTrigger onBlur={field.onBlur} ref={field.ref}>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {Array.from(
                        { length: MAX_CAPTURES },
                        (_, i) => i + 1,
                      ).map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {n} {n === 1 ? "capture" : "captures"}
                        </SelectItem>
                      ))}
                      <SelectItem value={CONTACT_SALES_SENTINEL}>
                        10+ (Contact sales)
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            {contactSales ? (
              <div
                className="rounded-lg border border-border bg-muted/50 p-4 space-y-3"
                role="status"
                aria-live="polite"
              >
                <p className="text-sm text-muted-foreground">
                  For 10+ avatar capture sessions, please contact sales at:{" "}
                  <span className="inline-flex items-center gap-1">
                    <a
                      href={`mailto:${SALES_EMAIL}`}
                      className="text-primary underline underline-offset-4 hover:text-primary/80"
                    >
                      {SALES_EMAIL}
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Copy sales email"
                      onClick={copyEmail}
                    >
                      {emailCopied ? (
                        <Check
                          className="text-green-600 dark:text-green-400"
                          aria-hidden="true"
                        />
                      ) : (
                        <Copy aria-hidden="true" />
                      )}
                    </Button>
                  </span>
                </p>
                <a
                  href={`mailto:${SALES_EMAIL}`}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                >
                  <Mail className="h-4 w-4" aria-hidden="true" />
                  Contact sales
                </a>
              </div>
            ) : (
              <>
                <FormField
                  control={form.control}
                  name="captureLocationType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Capture location</FormLabel>
                      <Select
                        value={field.value ?? ""}
                        onValueChange={(val) => {
                          field.onChange(val);
                          form.setValue("capitalCity", null);
                          form.setValue("suburbOrTown", "");
                          form.setValue("stateOrTerritory", "");
                          form.setValue("postcode", "");
                          form.setValue("addressLine1", "");
                          form.setValue("addressLine2", "");
                          form.setValue("locationNotes", "");
                        }}
                        name={field.name}
                      >
                        <FormControl>
                          <SelectTrigger onBlur={field.onBlur} ref={field.ref}>
                            <SelectValue placeholder="Select location type" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="capital_city">
                            {BOOKING_ADDRESS.cityOption}
                          </SelectItem>
                          <SelectItem value="regional_other">
                            {BOOKING_ADDRESS.otherOption}
                          </SelectItem>
                          <SelectItem value="multi_location">
                            Multi-location
                          </SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {captureLocationType === "capital_city" && (
                  <FormField
                    control={form.control}
                    name="capitalCity"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{BOOKING_ADDRESS.cityLabel}</FormLabel>
                        <Select
                          value={field.value ?? ""}
                          onValueChange={(val) => field.onChange(val)}
                          name={field.name}
                        >
                          <FormControl>
                            <SelectTrigger onBlur={field.onBlur} ref={field.ref}>
                              <SelectValue placeholder="Select city" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {bookingCities().map((city) => (
                              <SelectItem key={city} value={city}>
                                {CAPITAL_CITY_LABELS[city]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                {captureLocationType === "regional_other" && (
                  <div className="space-y-3">
                    <FormField
                      control={form.control}
                      name="suburbOrTown"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{BOOKING_ADDRESS.townLabel}</FormLabel>
                          <FormControl>
                            <Input
                              placeholder={BOOKING_ADDRESS.townPlaceholder}
                              {...field}
                              value={field.value ?? ""}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <FormField
                        control={form.control}
                        name="stateOrTerritory"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{BOOKING_ADDRESS.regionLabel}</FormLabel>
                            <FormControl>
                              <Input
                                placeholder={BOOKING_ADDRESS.regionPlaceholder}
                                {...field}
                                value={field.value ?? ""}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="postcode"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{BOOKING_ADDRESS.postcodeLabel}</FormLabel>
                            <FormControl>
                              <Input
                                placeholder={BOOKING_ADDRESS.postcodePlaceholder}
                                {...field}
                                value={field.value ?? ""}
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                    <FormField
                      control={form.control}
                      name="addressLine1"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            Address line 1{" "}
                            <span className="font-normal text-muted-foreground">
                              (optional)
                            </span>
                          </FormLabel>
                          <FormControl>
                            <Input
                              placeholder="e.g. 42 King Street"
                              {...field}
                              value={field.value ?? ""}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="addressLine2"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            Address line 2{" "}
                            <span className="font-normal text-muted-foreground">
                              (optional)
                            </span>
                          </FormLabel>
                          <FormControl>
                            <Input
                              placeholder="e.g. Level 3"
                              {...field}
                              value={field.value ?? ""}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name="locationNotes"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            Location notes{" "}
                            <span className="font-normal text-muted-foreground">
                              (optional)
                            </span>
                          </FormLabel>
                          <FormControl>
                            <Textarea
                              placeholder="Any additional location details…"
                              className="resize-none"
                              rows={2}
                              {...field}
                              value={field.value ?? ""}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                )}

                {captureLocationType === "multi_location" && (
                  <FormField
                    control={form.control}
                    name="locationNotes"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Location notes</FormLabel>
                        <p className="text-xs text-muted-foreground">
                          List the planned locations or describe the rollout.
                        </p>
                        <FormControl>
                          <Textarea
                            placeholder={BOOKING_ADDRESS.multiLocationPlaceholder}
                            className="resize-none"
                            rows={3}
                            {...field}
                            value={field.value ?? ""}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                )}

                <div className="grid grid-cols-2 gap-3">
                  <FormField
                    control={form.control}
                    name="timeStart"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Start time</FormLabel>
                        <FormControl>
                          <Input type="time" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="timeEnd"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>End time</FormLabel>
                        <FormControl>
                          <Input
                            type="time"
                            disabled
                            aria-label="End time (auto-calculated)"
                            {...field}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                {/* Participant sub-forms — one block per capture */}
                <div className="space-y-3">
                  <p className="text-sm font-medium">Participants</p>
                  {fields.map((fieldItem, index) => (
                    <div
                      key={fieldItem.id}
                      className="space-y-3 rounded-lg border border-border p-3"
                    >
                      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                        Capture {index + 1}
                      </p>
                      <div className="grid grid-cols-2 gap-3">
                        <FormField
                          control={form.control}
                          name={`participants.${index}.firstName`}
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>First name</FormLabel>
                              <FormControl>
                                <Input placeholder="Jane" {...field} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name={`participants.${index}.contactNumber`}
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Contact number</FormLabel>
                              <FormControl>
                                <Input
                                  type="tel"
                                  placeholder={currentMarket().phoneExample}
                                  {...field}
                                />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <FormField
                  control={form.control}
                  name="notes"
                  render={({ field }) => (
                    <FormItem>
                      <div className="flex items-baseline justify-between">
                        <FormLabel>
                          Notes{" "}
                          <span className="text-muted-foreground font-normal">
                            (optional)
                          </span>
                        </FormLabel>
                        <span
                          className={`text-xs tabular-nums ${
                            notesLength > NOTES_MAX
                              ? "text-destructive"
                              : "text-muted-foreground"
                          }`}
                          aria-live="polite"
                        >
                          {notesLength}/{NOTES_MAX}
                        </span>
                      </div>
                      <FormControl>
                        <Textarea
                          placeholder="Any context or requests for this session…"
                          className="resize-none"
                          rows={3}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </>
            )}

            <DialogFooter showCloseButton>
              {!contactSales && (
                <Button type="submit" disabled={form.formState.isSubmitting}>
                  {form.formState.isSubmitting
                    ? "Requesting…"
                    : "Request booking"}
                </Button>
              )}
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
