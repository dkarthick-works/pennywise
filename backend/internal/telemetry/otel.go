// Package telemetry exports traces, metrics and structured logs over OTLP/HTTP.
// Without an endpoint it leaves the global no-op providers in place.
package telemetry

import (
	"context"
	"errors"
	"os"

	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

// Setup installs the global signal providers. The returned shutdown
// flushes buffered telemetry and must be called before the process exits.
func Setup(ctx context.Context) (shutdown func(context.Context) error, err error) {
	common := os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") != ""
	logs := os.Getenv("OTEL_LOGS_EXPORTER") != "none" && (common || os.Getenv("OTEL_EXPORTER_OTLP_LOGS_ENDPOINT") != "")
	if !common && !logs {
		return func(context.Context) error { return nil }, nil
	}
	if os.Getenv("OTEL_SERVICE_NAME") == "" {
		os.Setenv("OTEL_SERVICE_NAME", "pennywise-api")
	}
	res := resource.Default() // reads OTEL_SERVICE_NAME / OTEL_RESOURCE_ATTRIBUTES

	var lp *sdklog.LoggerProvider
	if logs {
		exp, err := otlploghttp.New(ctx)
		if err != nil {
			return nil, err
		}
		lp = sdklog.NewLoggerProvider(
			sdklog.WithResource(res), sdklog.WithProcessor(sdklog.NewBatchProcessor(exp)),
		)
		if !common {
			otel.SetLoggerProvider(lp)
			return lp.Shutdown, nil
		}
	}
	shutdownLogs := func(ctx context.Context) error {
		if lp != nil {
			return lp.Shutdown(ctx)
		}
		return nil
	}

	traceExp, err := otlptracehttp.New(ctx)
	if err != nil {
		return nil, errors.Join(err, shutdownLogs(ctx))
	}
	tp := sdktrace.NewTracerProvider(
		sdktrace.WithBatcher(traceExp),
		sdktrace.WithResource(res),
		sdktrace.WithSampler(sdktrace.ParentBased(dropOrphanClientSpans{})),
	)

	metricExp, err := otlpmetrichttp.New(ctx)
	if err != nil {
		return nil, errors.Join(err, shutdownLogs(ctx), tp.Shutdown(ctx))
	}
	mp := sdkmetric.NewMeterProvider(
		sdkmetric.WithReader(sdkmetric.NewPeriodicReader(metricExp)),
		sdkmetric.WithResource(res),
	)

	if lp != nil {
		otel.SetLoggerProvider(lp)
	}
	otel.SetTracerProvider(tp)
	otel.SetMeterProvider(mp)
	otel.SetTextMapPropagator(propagation.NewCompositeTextMapPropagator(
		propagation.TraceContext{}, propagation.Baggage{}))

	return func(ctx context.Context) error {
		return errors.Join(shutdownLogs(ctx), tp.Shutdown(ctx), mp.Shutdown(ctx))
	}, nil
}

// dropOrphanClientSpans samples every root span except client spans (SQL
// queries, outbound HTTP) that have no parent: those come from background
// polling (SMS job claims) and startup, and would flood traces with noise.
type dropOrphanClientSpans struct{}

func (dropOrphanClientSpans) ShouldSample(p sdktrace.SamplingParameters) sdktrace.SamplingResult {
	if p.Kind == trace.SpanKindClient {
		return sdktrace.SamplingResult{Decision: sdktrace.Drop}
	}
	return sdktrace.AlwaysSample().ShouldSample(p)
}

func (dropOrphanClientSpans) Description() string { return "DropOrphanClientSpans" }
